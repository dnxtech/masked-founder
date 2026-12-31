// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test, console2} from "forge-std/Test.sol";
import {Semaphore} from "@semaphore-protocol/contracts/Semaphore.sol";
import {ISemaphore} from "@semaphore-protocol/contracts/interfaces/ISemaphore.sol";
import {ISemaphoreVerifier} from "@semaphore-protocol/contracts/interfaces/ISemaphoreVerifier.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {FounderRegistry} from "../contracts/FounderRegistry.sol";
import {FounderLauncherFactory} from "../contracts/FounderLauncherFactory.sol";
import {FounderLauncher, LaunchConfig} from "../contracts/FounderLauncher.sol";
import {IFlapCurve} from "../contracts/interfaces/IFlapCurve.sol";
import {IPortal} from "src/flap/IPortal.sol";
import {MockVerifier} from "./mocks/Mocks.sol";

interface ICurveCreate {
    struct NewTokenV6Params {
        string name;
        string symbol;
        string meta;
        uint8 dexThresh;
        bytes32 salt;
        uint8 migratorType;
        address quoteToken;
        uint256 quoteAmt;
        address beneficiary;
        bytes permitData;
        bytes32 extensionID;
        bytes extensionData;
        uint8 dexId;
        uint8 lpFeeProfile;
        uint16 buyTaxRate;
        uint16 sellTaxRate;
        uint64 taxDuration;
        uint64 antiFarmerDuration;
        uint16 mktBps;
        uint16 deflationBps;
        uint16 dividendBps;
        uint16 lpBps;
        uint256 minimumShareBalance;
        address dividendToken;
        address commissionReceiver;
        uint8 tokenVersion;
    }

    function newTokenV6(NewTokenV6Params calldata params) external payable returns (address token);
}

interface ITaxToken {
    function taxProcessor() external view returns (address);
}

interface ITaxProcessor {
    function marketAddress() external view returns (address);
}

/// @notice The contracts against Flap's live BSC testnet Portals, on a local fork. Nothing is sent to the chain.
///         The Groth16 verifier is mocked here; `scripts/e2e.ts` runs the same path with real proofs.
contract ForkTest is Test {
    address constant PORTAL = 0x000042108465206185A077Edc3F3fd2b49060000;
    address constant CURVE = 0x5bEacaF7ABCbB3aB280e80D007FD31fcE26510e9;
    address constant CURVE_TOKEN_IMPL = 0xE6Ff967a887084c16D0fD71548CF709542cc1557;
    address constant POOL_TOKEN_IMPL = 0x7777c57ff7dc441c1715b2e36fa581c48B782222;
    address constant WBNB = 0xae13d989daC2f0dEbFf460aC112a837C89BAa7cd;

    FounderRegistry registry;
    FounderLauncherFactory factory;
    Semaphore semaphore;
    address publisher = makeAddr("publisher");
    address payout = makeAddr("freshPayout");
    address backer = makeAddr("backer");

    function setUp() public {
        vm.createSelectFork(vm.envOr("FORK_RPC_URL", string("https://bsc-testnet-rpc.publicnode.com")));
        semaphore = new Semaphore(ISemaphoreVerifier(address(new MockVerifier())));
        registry = new FounderRegistry(semaphore, IFlapCurve(CURVE), publisher, 0.0005 ether);
        factory = new FounderLauncherFactory(registry, WBNB, 2.6 ether, 1 hours, 1 ether);
        vm.startPrank(publisher);
        registry.setFactory(address(factory));
        vm.stopPrank();
    }

    function _mine(address portal, address implementation, string memory seed) internal pure returns (bytes32 salt) {
        bytes32 codeHash = keccak256(
            abi.encodePacked(
                hex"3d602d80600a3d3981f3363d3d373d3d3d363d73", implementation, hex"5af43d82803e903d91602b57fd5bf3"
            )
        );
        salt = keccak256(bytes(seed));
        // Assembly reuses one buffer: ~65k tries would otherwise exhaust memory.
        assembly {
            let ptr := mload(0x40)
            mstore8(ptr, 0xff)
            mstore(add(ptr, 1), shl(96, portal))
            mstore(add(ptr, 53), codeHash)
            for {} 1 {} {
                mstore(add(ptr, 21), salt)
                if eq(and(keccak256(ptr, 85), 0xffff), 0x7777) { break }
                mstore(0, salt)
                salt := keccak256(0, 32)
            }
        }
    }

    function _curveToken(address creator, string memory seed, uint256 firstBuy) internal returns (address) {
        ICurveCreate.NewTokenV6Params memory p;
        p.name = seed;
        p.symbol = "PAST";
        p.meta = "meta";
        p.dexThresh = 1;
        p.salt = _mine(CURVE, CURVE_TOKEN_IMPL, seed);
        p.migratorType = 1;
        p.quoteAmt = firstBuy;
        p.beneficiary = creator;
        p.buyTaxRate = 300;
        p.sellTaxRate = 500;
        p.taxDuration = 365 days;
        p.antiFarmerDuration = 1 hours;
        p.mktBps = 10_000;
        p.tokenVersion = 6;
        vm.deal(creator, firstBuy);
        vm.prank(creator);
        return ICurveCreate(CURVE).newTokenV6{value: firstBuy}(p);
    }

    function test_enrolFromRealCurveTokensThenLaunchThroughRealPortal() public {
        address[] memory founders = new address[](8);
        address[] memory tokens = new address[](8);
        bytes32[] memory leaves = new bytes32[](8);
        for (uint256 i; i < 8; ++i) {
            founders[i] = makeAddr(string.concat("founder", vm.toString(i)));
            tokens[i] = _curveToken(founders[i], string.concat("past", vm.toString(i)), 0.001 ether);
            leaves[i] = keccak256(bytes.concat(keccak256(abi.encode(founders[i], tokens[i]))));
        }
        assertFalse(registry.passes(_curveToken(makeAddr("thin"), "thin", 0.0001 ether)), "below the reserve bar");

        bytes32[] memory level = leaves;
        bytes32[][] memory layers = new bytes32[][](3);
        for (uint256 d; d < 3; ++d) {
            layers[d] = level;
            bytes32[] memory next = new bytes32[](level.length / 2);
            for (uint256 i; i < next.length; ++i) {
                (bytes32 a, bytes32 b) = (level[2 * i], level[2 * i + 1]);
                next[i] = a < b ? keccak256(abi.encode(a, b)) : keccak256(abi.encode(b, a));
            }
            level = next;
        }
        vm.prank(publisher);
        registry.publishList(level[0], "fork");

        for (uint256 i; i < 8; ++i) {
            bytes32[] memory path = new bytes32[](3);
            uint256 index = i;
            for (uint256 d; d < 3; ++d) {
                path[d] = layers[d][index ^ 1];
                index /= 2;
            }
            ISemaphore.SemaphoreProof memory own;
            own.merkleTreeDepth = 16;
            own.merkleTreeRoot = 1000 + i;
            own.message = uint256(uint160(founders[i]));
            own.scope = registry.ENROL_SCOPE();
            vm.prank(founders[i]);
            registry.enrol(tokens[i], path, own);
        }

        LaunchConfig memory c = LaunchConfig({
            name: "Second Act",
            symbol: "ACT2",
            meta: "meta",
            salt: _mine(PORTAL, POOL_TOKEN_IMPL, "second act"),
            targetRaise: 2.6 ether,
            saleDuration: 1 days,
            openBy: uint64(block.timestamp + 1 hours),
            payout: payout
        });
        ISemaphore.SemaphoreProof memory p;
        p.merkleTreeDepth = 16;
        p.merkleTreeRoot = semaphore.getMerkleTreeRoot(registry.groupId());
        p.nullifier = 42;
        p.message = factory.messageFor(c);
        p.scope = registry.SCOPE();

        uint256 fee = IPortal(PORTAL).SALT_LOCK_FEE();
        address relayer = makeAddr("relayer");
        vm.deal(relayer, fee);
        vm.prank(relayer);
        uint256 gasBefore = gasleft();
        FounderLauncher l = FounderLauncher(IPortal(PORTAL).newLauncher{value: fee}(address(factory), abi.encode(c, p)));
        console2.log("newLauncher gas (mock verifier)", gasBefore - gasleft());

        vm.deal(backer, 2.6 ether);
        vm.prank(backer);
        gasBefore = gasleft();
        l.contribute{value: 2.6 ether}();
        console2.log("launch gas", gasBefore - gasleft());

        assertEq(uint16(uint160(l.token())), 0x7777);
        assertEq(
            ITaxProcessor(ITaxToken(l.token()).taxProcessor()).marketAddress(),
            payout,
            "the tax goes to the wallet the proof named"
        );
        assertGe(IERC20(WBNB).balanceOf(l.pool()), 2.6 ether - 0.05 ether, "pool holds the raise");
        vm.prank(backer);
        l.claim();
        assertEq(IERC20(l.token()).balanceOf(backer), 500_000 ether);

        vm.warp(block.timestamp + 1 hours);
        l.freeRecord();
        assertEq(registry.holderOf(42), address(0));
    }
}
