// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {Semaphore} from "@semaphore-protocol/contracts/Semaphore.sol";
import {ISemaphore} from "@semaphore-protocol/contracts/interfaces/ISemaphore.sol";
import {ISemaphoreVerifier} from "@semaphore-protocol/contracts/interfaces/ISemaphoreVerifier.sol";
import {PoseidonT3} from "poseidon-solidity/PoseidonT3.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {FounderRegistry} from "../contracts/FounderRegistry.sol";
import {FounderLauncherFactory} from "../contracts/FounderLauncherFactory.sol";
import {FounderLauncher, LaunchConfig} from "../contracts/FounderLauncher.sol";
import {IFlapCurve} from "../contracts/interfaces/IFlapCurve.sol";
import {LauncherFactoryBase} from "src/flap/LauncherFactoryBase.sol";
import {LauncherBase} from "src/flap/LauncherBase.sol";
import {MockVerifier, MockCurve, MockPortal, MockToken} from "./mocks/Mocks.sol";

/// @dev Reenters `refund` when paid.
contract Reenterer {
    FounderLauncher internal target;
    uint256 public reentries;

    function put(FounderLauncher t) external payable {
        target = t;
        t.contribute{value: msg.value}();
    }

    function take() external {
        target.refund();
    }

    receive() external payable {
        reentries++;
        try target.refund() {} catch {}
    }
}

contract FounderTest is Test {
    address constant PORTAL = 0x000042108465206185A077Edc3F3fd2b49060000;
    uint256 constant FOUNDERS = 8;

    MockVerifier verifier;
    MockCurve curve;
    MockPortal portal;
    MockToken wbnb;
    Semaphore semaphore;
    FounderRegistry registry;
    FounderLauncherFactory factory;

    address publisher = makeAddr("publisher");
    address relayer = makeAddr("relayer");
    address payout = makeAddr("payout");
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");

    address[] founders;
    address[] tokens;
    bytes32[] leaves;

    function setUp() public {
        vm.chainId(97);
        vm.warp(1_800_000_000);
        verifier = new MockVerifier();
        curve = new MockCurve();
        deployCodeTo("Mocks.sol:MockPortal", PORTAL);
        portal = MockPortal(PORTAL);
        wbnb = new MockToken(PORTAL, 1_000_000 ether);
        portal.setWbnb(address(wbnb));

        semaphore = new Semaphore(ISemaphoreVerifier(address(verifier)));
        registry = new FounderRegistry(semaphore, IFlapCurve(address(curve)), publisher, 0.0005 ether);
        factory = new FounderLauncherFactory(registry, address(wbnb), 2.6 ether, 1 hours, 1 ether);

        // Nine listed (founder, token) pairs; the first eight enrol.
        for (uint256 i; i < 9; ++i) {
            founders.push(makeAddr(string.concat("founder", vm.toString(i))));
            tokens.push(makeAddr(string.concat("token", vm.toString(i))));
            curve.set(tokens[i], 1, 0.001 ether);
            leaves.push(keccak256(bytes.concat(keccak256(abi.encode(founders[i], tokens[i])))));
        }
        vm.startPrank(publisher);
        registry.setFactory(address(factory));
        registry.publishList(_root(leaves), "list.json");
        vm.stopPrank();
        for (uint256 i; i < FOUNDERS; ++i) {
            _enrol(i);
        }
    }

    // ── Merkle helpers (sorted pairs, as OpenZeppelin verifies) ──────────────

    function _pair(bytes32 a, bytes32 b) internal pure returns (bytes32) {
        return a < b ? keccak256(abi.encode(a, b)) : keccak256(abi.encode(b, a));
    }

    function _up(bytes32[] memory level) internal pure returns (bytes32[] memory next) {
        next = new bytes32[]((level.length + 1) / 2);
        for (uint256 i; i < level.length; i += 2) {
            next[i / 2] = i + 1 < level.length ? _pair(level[i], level[i + 1]) : level[i];
        }
    }

    function _root(bytes32[] memory level) internal pure returns (bytes32) {
        while (level.length > 1) level = _up(level);
        return level[0];
    }

    function _path(uint256 index) internal view returns (bytes32[] memory path) {
        bytes32[] memory level = leaves;
        bytes32[] memory tmp = new bytes32[](16);
        uint256 n;
        while (level.length > 1) {
            uint256 sibling = index ^ 1;
            if (sibling < level.length) tmp[n++] = level[sibling];
            index /= 2;
            level = _up(level);
        }
        path = new bytes32[](n);
        for (uint256 i; i < n; ++i) {
            path[i] = tmp[i];
        }
    }

    /// The mock verifier accepts any points, so only the public inputs matter here.
    function _own(uint256 commitment, address who) internal view returns (ISemaphore.SemaphoreProof memory p) {
        p.merkleTreeDepth = 16;
        p.merkleTreeRoot = commitment;
        p.message = uint256(uint160(who));
        p.scope = registry.ENROL_SCOPE();
    }

    function _tryEnrol(address who, uint256 commitment, address token, bytes32[] memory path, bytes4 reason) internal {
        ISemaphore.SemaphoreProof memory own = _own(commitment, who);
        vm.expectRevert(reason);
        vm.prank(who);
        registry.enrol(token, path, own);
    }

    function _enrol(uint256 i) internal {
        bytes32[] memory path = _path(i);
        ISemaphore.SemaphoreProof memory own = _own(1000 + i, founders[i]);
        vm.prank(founders[i]);
        registry.enrol(tokens[i], path, own);
    }

    // ── Launch helpers ───────────────────────────────────────────────────────

    function _config() internal view returns (LaunchConfig memory) {
        return LaunchConfig({
            name: "Second Act",
            symbol: "ACT2",
            meta: "meta",
            salt: keccak256("salt"),
            targetRaise: 2.6 ether,
            saleDuration: 1 days,
            openBy: uint64(block.timestamp + 1 hours),
            payout: payout
        });
    }

    function _proof(LaunchConfig memory c, uint256 nullifier)
        internal
        view
        returns (ISemaphore.SemaphoreProof memory p)
    {
        p.merkleTreeDepth = 16;
        p.merkleTreeRoot = semaphore.getMerkleTreeRoot(registry.groupId());
        p.nullifier = nullifier;
        p.message = factory.messageFor(c);
        p.scope = registry.SCOPE();
    }

    function _open(LaunchConfig memory c, ISemaphore.SemaphoreProof memory p) internal returns (FounderLauncher) {
        vm.deal(relayer, 0.005 ether);
        vm.prank(relayer);
        return FounderLauncher(portal.newLauncher{value: 0.005 ether}(address(factory), abi.encode(c, p)));
    }

    function _expectOpenRevert(LaunchConfig memory c, ISemaphore.SemaphoreProof memory p, bytes memory reason)
        internal
    {
        vm.deal(relayer, 0.005 ether);
        vm.expectRevert(reason);
        vm.prank(relayer);
        portal.newLauncher{value: 0.005 ether}(address(factory), abi.encode(c, p));
    }

    function _opened(uint256 nullifier) internal returns (FounderLauncher) {
        LaunchConfig memory c = _config();
        return _open(c, _proof(c, nullifier));
    }

    function _put(FounderLauncher l, address who, uint256 amount) internal {
        vm.deal(who, amount);
        vm.prank(who);
        l.contribute{value: amount}();
    }

    // ── Enrolment ────────────────────────────────────────────────────────────

    function test_enrolCountsAndKeepsLeafOrder() public view {
        assertEq(registry.activeMembers(), 8);
        uint256[] memory l = registry.allLeaves();
        assertEq(l.length, 8);
        assertEq(l[3], 1003);
    }

    function test_enrolRejectsUnlistedPair() public {
        _tryEnrol(alice, 9, tokens[8], _path(8), FounderRegistry.NotListed.selector);
        // A listed founder cannot borrow someone else's token.
        _tryEnrol(founders[8], 9, tokens[0], _path(0), FounderRegistry.NotListed.selector);
    }

    function test_enrolRejectsFailingToken() public {
        curve.set(tokens[8], 1, 0.0004 ether);
        bytes32[] memory path = _path(8);
        ISemaphore.SemaphoreProof memory own = _own(9, founders[8]);
        vm.expectRevert(abi.encodeWithSelector(FounderRegistry.TokenFailsTest.selector, tokens[8]));
        vm.prank(founders[8]);
        registry.enrol(tokens[8], path, own);
    }

    function test_enrolOncePerCreator() public {
        _tryEnrol(founders[0], 9, tokens[0], _path(0), FounderRegistry.AlreadyEnrolled.selector);
    }

    function test_enrolNeedsTheSecretProvedForThisCaller() public {
        bytes32[] memory path = _path(8);
        // Someone else's proof, a launch-scoped proof, and a proof the verifier refuses.
        ISemaphore.SemaphoreProof memory own = _own(9, alice);
        vm.expectRevert(FounderRegistry.InvalidProof.selector);
        vm.prank(founders[8]);
        registry.enrol(tokens[8], path, own);

        own = _own(9, founders[8]);
        own.scope = registry.SCOPE();
        vm.expectRevert(FounderRegistry.InvalidProof.selector);
        vm.prank(founders[8]);
        registry.enrol(tokens[8], path, own);

        verifier.setOk(false);
        _tryEnrol(founders[8], 9, tokens[8], path, FounderRegistry.InvalidProof.selector);
    }

    /// Removing yourself and enrolling again must not buy a second record while a raise is live.
    function test_leavingAndRejoiningKeepsTheSameIdentity() public {
        curve.set(tokens[2], 1, 0);
        registry.remove(1002, _siblings(2));
        curve.set(tokens[2], 1, 1 ether);
        _tryEnrol(founders[2], 4242, tokens[2], _path(2), FounderRegistry.IdentityIsPermanent.selector);
        _enrol(2);
        assertEq(registry.commitmentOf(founders[2]), 1002);
    }

    function test_passes() public {
        curve.set(tokens[8], 4, 0);
        assertTrue(registry.passes(tokens[8]), "listed on a DEX");
        curve.set(tokens[8], 5, 1 ether);
        assertFalse(registry.passes(tokens[8]), "staged");
        assertFalse(registry.passes(alice), "unknown token");
    }

    function test_onlyPublisherManages() public {
        vm.expectRevert(FounderRegistry.NotPublisher.selector);
        registry.publishList(bytes32(0), "");
        vm.expectRevert(FounderRegistry.NotPublisher.selector);
        registry.setFactory(alice);
        vm.expectRevert(FounderRegistry.FactoryAlreadySet.selector);
        vm.prank(publisher);
        registry.setFactory(alice);
    }

    /// Siblings for leaf `index` in the 8-leaf Semaphore tree.
    function _siblings(uint256 index) internal view returns (uint256[] memory s) {
        uint256[] memory level = registry.allLeaves();
        s = new uint256[](3);
        for (uint256 d; d < 3; ++d) {
            s[d] = level[index ^ 1];
            uint256[] memory next = new uint256[](level.length / 2);
            for (uint256 i; i < next.length; ++i) {
                next[i] = PoseidonT3.hash([level[2 * i], level[2 * i + 1]]);
            }
            level = next;
            index /= 2;
        }
    }

    function test_removeOnlyWhenTokenFails() public {
        uint256[] memory s = _siblings(2);
        vm.expectRevert(abi.encodeWithSelector(FounderRegistry.TokenStillPasses.selector, tokens[2]));
        registry.remove(1002, s);

        curve.set(tokens[2], 1, 0);
        registry.remove(1002, s);
        assertEq(registry.activeMembers(), 7);
        assertEq(registry.allLeaves()[2], 0);
        assertFalse(registry.enrolled(founders[2]));

        curve.set(tokens[2], 1, 1 ether);
        _enrol(2);
        assertEq(registry.activeMembers(), 8);
    }

    function test_openNeedsEightActive() public {
        curve.set(tokens[2], 1, 0);
        registry.remove(1002, _siblings(2));
        LaunchConfig memory c = _config();
        _expectOpenRevert(c, _proof(c, 1), abi.encodeWithSelector(FounderRegistry.TooFewFounders.selector, 7));
    }

    // ── Opening a raise ──────────────────────────────────────────────────────

    function test_openRecordsLauncherAndLocksSalt() public {
        FounderLauncher l = _opened(77);
        assertEq(registry.holderOf(77), address(l));
        assertEq(portal.locker(keccak256("salt")), address(l));
        assertEq(l.payout(), payout);
        assertEq(factory.launchers()[0], address(l));
        assertGt(bytes(l.description()).length, 0);
    }

    function test_crowdIsFixedWhenTheRaiseOpens() public {
        FounderLauncher l = _opened(77);
        _enrol(8);
        assertEq(l.crowd(), 8);
        assertEq(registry.activeMembers(), 9);
        assertEq(l.openedBlock(), block.number);
    }

    function test_openRejectsAnyChangedField() public {
        LaunchConfig memory c = _config();
        ISemaphore.SemaphoreProof memory p = _proof(c, 1);
        c.payout = bob; // a copied proof cannot redirect the founder's tax
        _expectOpenRevert(c, p, abi.encodeWithSelector(FounderRegistry.WrongMessage.selector));
    }

    function test_openRejectsWrongScope() public {
        LaunchConfig memory c = _config();
        ISemaphore.SemaphoreProof memory p = _proof(c, 1);
        p.scope = 1;
        _expectOpenRevert(c, p, abi.encodeWithSelector(FounderRegistry.WrongScope.selector));
    }

    function test_openRejectsBadProof() public {
        verifier.setOk(false);
        LaunchConfig memory c = _config();
        _expectOpenRevert(c, _proof(c, 1), abi.encodeWithSelector(FounderRegistry.InvalidProof.selector));
    }

    function test_openRejectsOldRoot() public {
        LaunchConfig memory c = _config();
        ISemaphore.SemaphoreProof memory p = _proof(c, 1);
        _enrol(8);
        _expectOpenRevert(c, p, abi.encodeWithSelector(FounderRegistry.StaleGroup.selector));
    }

    function test_openRejectsExpiredAndBadConfig() public {
        LaunchConfig memory c = _config();
        c.openBy = uint64(block.timestamp - 1);
        _expectOpenRevert(c, _proof(c, 1), abi.encodeWithSelector(FounderLauncherFactory.ProofExpired.selector));
        c = _config();
        c.targetRaise = 1 ether;
        _expectOpenRevert(c, _proof(c, 1), abi.encodeWithSelector(FounderLauncherFactory.BadConfig.selector));
        c = _config();
        c.saleDuration = 9 minutes;
        _expectOpenRevert(c, _proof(c, 1), abi.encodeWithSelector(FounderLauncherFactory.BadConfig.selector));
        c = _config();
        c.payout = address(0);
        _expectOpenRevert(c, _proof(c, 1), abi.encodeWithSelector(FounderLauncherFactory.BadConfig.selector));
    }

    function test_secondLaunchOnSameRecordRejected() public {
        FounderLauncher first = _opened(77);
        LaunchConfig memory c = _config();
        c.salt = keccak256("other");
        _expectOpenRevert(c, _proof(c, 77), abi.encodeWithSelector(FounderRegistry.RecordInUse.selector, first));
        // Another founder's record is unaffected.
        _open(c, _proof(c, 78));
    }

    function test_oldProofCannotReopenAfterRecordFreed() public {
        LaunchConfig memory c = _config();
        c.openBy = uint64(block.timestamp + 10 days);
        ISemaphore.SemaphoreProof memory p = _proof(c, 77);
        FounderLauncher l = _open(c, p);
        vm.warp(block.timestamp + 1 days);
        l.freeRecord();
        portal.unlock(c.salt);
        _expectOpenRevert(c, p, abi.encodeWithSelector(FounderRegistry.ProofAlreadyUsed.selector));
        c.salt = keccak256("next");
        _open(c, _proof(c, 77));
    }

    function test_onlyFactoryTakesAndOnlyPortalOpens() public {
        LaunchConfig memory c = _config();
        ISemaphore.SemaphoreProof memory p = _proof(c, 1);
        vm.expectRevert(FounderRegistry.NotFactory.selector);
        registry.take(p, p.message, alice);
        vm.expectRevert(abi.encodeWithSelector(LauncherFactoryBase.NotHub.selector, address(this)));
        factory.newLauncher(address(this), abi.encode(c, p));
        vm.expectRevert(FounderRegistry.NotHolder.selector);
        registry.free(1);
    }

    // ── The raise ────────────────────────────────────────────────────────────

    function test_targetLaunchesAndBackersClaimProRata() public {
        FounderLauncher l = _opened(1);
        _put(l, alice, 2 ether);
        _put(l, bob, 0.6 ether);
        assertGt(l.launchedAt(), 0);
        assertEq(portal.lastPayout(), payout);

        vm.prank(alice);
        l.claim();
        vm.prank(bob);
        l.claim();
        IERC20 token = IERC20(l.token());
        assertEq(token.balanceOf(alice), uint256(2 ether) * 500_000 ether / 2.6 ether);
        assertEq(token.balanceOf(alice) + token.balanceOf(bob), 500_000 ether - token.balanceOf(address(l)));
        assertLe(token.balanceOf(address(l)), 1, "only rounding dust stays");

        vm.expectRevert(FounderLauncher.NothingToTake.selector);
        vm.prank(alice);
        l.claim();
        vm.expectRevert(FounderLauncher.AlreadyLaunched.selector);
        vm.prank(alice);
        l.refund();
    }

    function test_contributeLimits() public {
        FounderLauncher l = _opened(1);
        vm.expectRevert(FounderLauncher.BadAmount.selector);
        l.contribute{value: 0}();
        vm.deal(alice, 1 ether);
        vm.warp(block.timestamp + 1 days);
        vm.expectRevert(FounderLauncher.SaleClosed.selector);
        vm.prank(alice);
        l.contribute{value: 1 ether}();
    }

    function test_overshootIsReturnedAndStillLaunches() public {
        FounderLauncher l = _opened(1);
        _put(l, bob, 1); // dust sent ahead of the last backer
        _put(l, alice, 3 ether);
        assertGt(l.launchedAt(), 0);
        assertEq(l.contributions(alice), 2.6 ether - 1);
        assertEq(alice.balance, 0.4 ether + 1);

        vm.expectRevert(FounderLauncher.BadAmount.selector);
        vm.prank(bob);
        l.contribute{value: 0}();
    }

    function test_missedTargetRefundsOnceEvenIfReentered() public {
        FounderLauncher l = _opened(1);
        _put(l, alice, 1 ether);
        Reenterer r = new Reenterer();
        r.put{value: 1 ether}(l);

        vm.expectRevert(FounderLauncher.SaleOpen.selector);
        r.take();
        vm.expectRevert(FounderLauncher.SaleOpen.selector);
        l.freeRecord();

        vm.warp(block.timestamp + 1 days);
        r.take();
        assertEq(address(r).balance, 1 ether);
        assertEq(address(l).balance, 1 ether);
        vm.prank(alice);
        l.refund();
        assertEq(alice.balance, 1 ether);

        l.freeRecord();
        assertEq(registry.holderOf(1), address(0));
        vm.expectRevert(FounderLauncher.NothingToTake.selector);
        l.freeRecord();
    }

    function test_recordFreedOnlyAfterProbationWithPool() public {
        FounderLauncher l = _opened(1);
        _put(l, alice, 2.6 ether);
        vm.expectRevert(FounderLauncher.RecordStillHeld.selector);
        l.freeRecord();

        vm.warp(block.timestamp + 1 hours);
        address pool = l.pool();
        uint256 pooled = wbnb.balanceOf(pool);
        vm.prank(pool);
        wbnb.transfer(alice, pooled - 0.5 ether);
        vm.expectRevert(FounderLauncher.RecordStillHeld.selector);
        l.freeRecord();

        vm.prank(alice);
        wbnb.transfer(pool, 0.5 ether);
        l.freeRecord();
        assertEq(registry.holderOf(1), address(0));
    }

    function test_distributionOnlyDuringLaunch() public {
        FounderLauncher l = _opened(1);
        vm.expectRevert(abi.encodeWithSelector(LauncherBase.NotHub.selector, address(this)));
        l.initializeDistribution(address(wbnb), 500_000 ether, "", bytes32(0));
        vm.expectRevert(FounderLauncher.UnauthorizedDistribution.selector);
        vm.prank(PORTAL);
        l.initializeDistribution(address(wbnb), 500_000 ether, "", bytes32(0));
    }
}
