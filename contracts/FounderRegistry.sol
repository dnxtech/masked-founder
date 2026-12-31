// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ISemaphore} from "@semaphore-protocol/contracts/interfaces/ISemaphore.sol";
import {ISemaphoreGroups} from "@semaphore-protocol/contracts/interfaces/ISemaphoreGroups.sol";
import {ISemaphoreVerifier} from "@semaphore-protocol/contracts/interfaces/ISemaphoreVerifier.sol";
import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";
import {IFlapCurve} from "./interfaces/IFlapCurve.sol";

interface IHasVerifier {
    function verifier() external view returns (ISemaphoreVerifier);
}

/// @title FounderRegistry
/// @notice The "proven founders" group. A creator of an earlier Flap token enrols once, in public. Later the launch
///         factory accepts a zero-knowledge proof of membership that does not say which member made it.
///
///         What it shows: the prover knows a secret that a listed creator address enrolled. It does not show that
///         the key is still held, or that the earlier token's holders were treated well.
contract FounderRegistry {
    struct Member {
        address creator;
        address token;
        uint256 index; // leaf position in the Semaphore tree
    }

    /// @notice Fewest active members before anyone may hide among them.
    uint256 public constant MIN_FOUNDERS = 8;
    /// @notice Fixed proof scope, so one identity has one nullifier here: one live launch per enrolment.
    uint256 public constant SCOPE = uint256(keccak256("masked-founder.live-launch.v1"));

    /// @notice Scope of the enrolment proof. Different from `SCOPE`, so enrolling reveals nothing about a launch.
    uint256 public constant ENROL_SCOPE = uint256(keccak256("masked-founder.enrol.v1"));

    ISemaphore public immutable semaphore;
    ISemaphoreVerifier internal immutable verifier;
    IFlapCurve public immutable curve;
    /// @notice Publishes the list of (creator, token) pairs. Flap records creators only in events, so this is a
    ///         trusted input that anyone can rebuild from the logs and compare.
    address public immutable publisher;
    /// @notice A token still on the bonding curve passes with at least this much reserve. `type(uint256).max` means
    ///         only tokens already listed on a DEX pass.
    uint256 public immutable minReserve;
    uint256 public immutable groupId;

    address public factory;
    bytes32 public listRoot;
    string public listUri;

    mapping(address creator => bool) public enrolled;
    /// @notice The one identity a creator may ever use here, so leaving and enrolling again never buys a new record.
    mapping(address creator => uint256) public commitmentOf;
    mapping(uint256 commitment => Member) public members;
    /// @dev Leaves in tree order, zero where removed, so a page can rebuild the tree without reading logs.
    uint256[] internal leaves;
    uint256 public activeMembers;

    /// @notice The Launcher holding each record. Zero means the record is free.
    mapping(uint256 nullifier => address launcher) public holderOf;
    /// @notice Proof messages already used, so a public proof cannot reopen a launch once its record is free.
    mapping(uint256 message => bool) public used;

    event ListPublished(bytes32 root, string uri);
    event Enrolled(address indexed creator, address indexed token, uint256 commitment);
    event Removed(address indexed creator, address indexed token, uint256 commitment);
    event RecordTaken(uint256 indexed nullifier, address indexed launcher);
    event RecordFreed(uint256 indexed nullifier, address indexed launcher);

    error NotPublisher();
    error NotFactory();
    error FactoryAlreadySet();
    error AlreadyEnrolled();
    error IdentityIsPermanent();
    error NotListed();
    error TokenFailsTest(address token);
    error TokenStillPasses(address token);
    error UnknownMember();
    error TooFewFounders(uint256 active);
    error WrongScope();
    error WrongMessage();
    error ProofAlreadyUsed();
    error RecordInUse(address launcher);
    error StaleGroup();
    error InvalidProof();
    error NotHolder();

    constructor(ISemaphore semaphore_, IFlapCurve curve_, address publisher_, uint256 minReserve_) {
        semaphore = semaphore_;
        verifier = IHasVerifier(address(semaphore_)).verifier();
        curve = curve_;
        publisher = publisher_;
        minReserve = minReserve_;
        // Duration 0: only the current root verifies, so a removed member cannot prove against an older tree.
        groupId = semaphore_.createGroup(address(this), 0);
    }

    /// @notice One-time link to the launch factory, by the publisher.
    function setFactory(address factory_) external {
        if (msg.sender != publisher) revert NotPublisher();
        if (factory != address(0)) revert FactoryAlreadySet();
        factory = factory_;
    }

    function publishList(bytes32 root, string calldata uri) external {
        if (msg.sender != publisher) revert NotPublisher();
        listRoot = root;
        listUri = uri;
        emit ListPublished(root, uri);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Membership
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Join as the listed creator of `token`. Public: it says who may later launch anonymously.
    /// @param listProof Merkle proof that (msg.sender, token) is in the published list.
    /// @param own Proof that the caller holds the secret of the identity being enrolled: membership of the one-member
    ///        group whose root is that commitment, with the caller's address as message. Without it anyone could enrol
    ///        another founder's commitment first and take their place.
    function enrol(address token, bytes32[] calldata listProof, ISemaphore.SemaphoreProof calldata own) external {
        if (enrolled[msg.sender]) revert AlreadyEnrolled();
        uint256 commitment = own.merkleTreeRoot;
        uint256 bound = commitmentOf[msg.sender];
        if (bound != 0 && bound != commitment) revert IdentityIsPermanent();
        bytes32 leaf = keccak256(bytes.concat(keccak256(abi.encode(msg.sender, token))));
        if (!MerkleProof.verifyCalldata(listProof, listRoot, leaf)) revert NotListed();
        if (!passes(token)) revert TokenFailsTest(token);
        if (!_holdsSecret(own)) revert InvalidProof();

        commitmentOf[msg.sender] = commitment;
        enrolled[msg.sender] = true;
        members[commitment] = Member(msg.sender, token, leaves.length);
        leaves.push(commitment);
        activeMembers++;
        // Reverts on a zero, out-of-field or repeated commitment.
        semaphore.addMember(groupId, commitment);
        emit Enrolled(msg.sender, token, commitment);
    }

    function _holdsSecret(ISemaphore.SemaphoreProof calldata p) private view returns (bool) {
        if (p.message != uint256(uint160(msg.sender)) || p.scope != ENROL_SCOPE) return false;
        if (p.merkleTreeDepth < 1 || p.merkleTreeDepth > 32) return false;
        // The same call and field hashing as `Semaphore.verifyProof`, without needing a group on-chain.
        return verifier.verifyProof(
            [p.points[0], p.points[1]],
            [[p.points[2], p.points[3]], [p.points[4], p.points[5]]],
            [p.points[6], p.points[7]],
            [p.merkleTreeRoot, p.nullifier, _field(p.message), _field(p.scope)],
            p.merkleTreeDepth
        );
    }

    function _field(uint256 value) private pure returns (uint256) {
        return uint256(keccak256(abi.encodePacked(value))) >> 8;
    }

    /// @notice Anyone may remove a member whose token no longer passes.
    /// @param siblings Merkle siblings of the leaf, built from `allLeaves()`.
    function remove(uint256 commitment, uint256[] calldata siblings) external {
        Member memory m = members[commitment];
        if (m.creator == address(0)) revert UnknownMember();
        if (passes(m.token)) revert TokenStillPasses(m.token);

        delete members[commitment];
        leaves[m.index] = 0;
        enrolled[m.creator] = false;
        activeMembers--;
        semaphore.removeMember(groupId, commitment, siblings);
        emit Removed(m.creator, m.token, commitment);
    }

    /// @notice The old-token test.
    function passes(address token) public view returns (bool) {
        try curve.getTokenV8Safe(token) returns (IFlapCurve.TokenState memory s) {
            return s.status == 4 || (s.status == 1 && s.reserve >= minReserve);
        } catch {
            return false;
        }
    }

    function allLeaves() external view returns (uint256[] memory) {
        return leaves;
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Records
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Check a membership proof and give its record to `launcher`. Factory only.
    /// @param message What the factory requires the proof to have signed: the hash of the launch it opens.
    function take(ISemaphore.SemaphoreProof calldata proof, uint256 message, address launcher) external {
        if (msg.sender != factory) revert NotFactory();
        if (activeMembers < MIN_FOUNDERS) revert TooFewFounders(activeMembers);
        if (proof.scope != SCOPE) revert WrongScope();
        if (proof.message != message) revert WrongMessage();
        if (used[message]) revert ProofAlreadyUsed();
        address holder = holderOf[proof.nullifier];
        if (holder != address(0)) revert RecordInUse(holder);
        if (proof.merkleTreeRoot != ISemaphoreGroups(address(semaphore)).getMerkleTreeRoot(groupId)) {
            revert StaleGroup();
        }
        // `verifyProof`, not `validateProof`: that one burns the nullifier for good, and a record can be freed.
        if (!semaphore.verifyProof(groupId, proof)) revert InvalidProof();

        used[message] = true;
        holderOf[proof.nullifier] = launcher;
        emit RecordTaken(proof.nullifier, launcher);
    }

    /// @notice Give a record back. Only the Launcher holding it, under its own rules.
    function free(uint256 nullifier) external {
        if (holderOf[nullifier] != msg.sender) revert NotHolder();
        delete holderOf[nullifier];
        emit RecordFreed(nullifier, msg.sender);
    }
}
