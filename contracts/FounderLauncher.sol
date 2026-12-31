// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeTransferLib} from "solady/utils/SafeTransferLib.sol";
import {LauncherBase} from "src/flap/LauncherBase.sol";
import {IPortal, IPortalTypes} from "src/flap/IPortal.sol";
import {IStrategy} from "src/flap/IStrategy.sol";
import {Distribution, DistributionTarget} from "src/flap/Distribution.sol";
import {LauncherDescription} from "src/flap/LauncherHelper.sol";
import {FounderRegistry} from "./FounderRegistry.sol";

/// @notice Everything the founder's proof commits to. Changing any field breaks the proof.
struct LaunchConfig {
    string name;
    string symbol;
    string meta;
    bytes32 salt; // token address must end in 7777
    uint256 targetRaise;
    uint64 saleDuration;
    uint64 openBy; // the proof is useless after this time
    address payout; // the founder's fresh address: receives the trading tax
}

/// @title FounderLauncher
/// @notice One raise for a founder who proved membership in `FounderRegistry` without saying which member they are.
///         Half the supply seeds the pool with the whole raise, half goes to backers pro rata (the shape of Flap's
///         `MintLauncher`, so a backer's tokens are worth what they paid at the opening price).
/// @dev Deployed directly by the factory: no proxy and no upgrade path.
contract FounderLauncher is LauncherBase, IStrategy {
    using SafeTransferLib for address;

    uint256 public constant TOTAL_SUPPLY = 1_000_000 ether;
    uint256 public constant POOL_TOKEN = TOTAL_SUPPLY / 2;
    uint256 internal constant BACKER_TOKEN = TOTAL_SUPPLY - POOL_TOKEN;

    address internal immutable hub;
    address internal immutable wbnb;
    FounderRegistry public immutable registry;
    /// @notice The record this raise holds. It links two launches by one founder, never to a wallet.
    uint256 public immutable nullifier;
    address public immutable payout;
    /// @notice How many founders were enrolled when this raise opened: the crowd its founder hides in. Later
    ///         enrolments do not widen it.
    uint256 public immutable crowd;
    /// @notice The block the raise opened in, so anyone can rebuild that crowd from the registry's events.
    uint256 public immutable openedBlock;
    uint256 public immutable targetRaise;
    uint256 public immutable saleDeadline;
    bytes32 public immutable launchSalt;
    /// @notice After a launch, the record can be freed once this long has passed and the pool still holds
    ///         `minPoolBnb`.
    uint256 public immutable probation;
    uint256 public immutable minPoolBnb;

    string public name;
    string public symbol;
    string public meta;

    uint256 public raised;
    mapping(address account => uint256) public contributions;
    uint256 public launchedAt;
    address public token;
    address public pool;
    mapping(address account => bool) public claimed;
    bool public recordFreed;
    bool internal launching;

    event Contributed(address indexed account, uint256 amount);
    event Launched(address indexed token, address indexed pool);
    event Claimed(address indexed account, uint256 amount);
    event Refunded(address indexed account, uint256 amount);

    error SaleClosed();
    error SaleOpen();
    error BadAmount();
    error LaunchInProgress();
    error UnauthorizedDistribution();
    error NotLaunched();
    error AlreadyLaunched();
    error NothingToTake();
    error RecordStillHeld();
    error TransferFailed();

    struct Setup {
        address hub;
        address wbnb;
        FounderRegistry registry;
        uint256 nullifier;
        uint256 crowd;
        uint256 probation;
        uint256 minPoolBnb;
    }

    /// @dev `msg.value` is Flap's salt-lock fee. The lock is taken here so the Portal records this Launcher as the
    ///      locker, and nobody else can use the salt before the raise fills.
    constructor(Setup memory s, LaunchConfig memory c) payable {
        hub = s.hub;
        wbnb = s.wbnb;
        registry = s.registry;
        nullifier = s.nullifier;
        crowd = s.crowd;
        openedBlock = block.number;
        probation = s.probation;
        minPoolBnb = s.minPoolBnb;
        payout = c.payout;
        targetRaise = c.targetRaise;
        saleDeadline = block.timestamp + c.saleDuration;
        launchSalt = c.salt;
        name = c.name;
        symbol = c.symbol;
        meta = c.meta;
        IPortal(s.hub).lockSalt{value: msg.value}(c.salt, uint8(IPortalTypes.LaunchKind.DIRECT_V2_POOL_TAX));
    }

    function _getHub() internal view override returns (address) {
        return hub;
    }

    function _description() internal view override returns (LauncherDescription memory d) {
        d.name = name;
        d.symbol = symbol;
        d.targetRaise = targetRaise;
        d.poolTokenRatio = (POOL_TOKEN * 1e18) / TOTAL_SUPPLY;
        d.titleZh = unicode"匿名的已验证创建者";
        d.titleEn = "Masked founder raise";
        d.summaryZh =
            unicode"发起人以零知识证明自己是已登记的往期代币创建者之一，但不透露是哪一位。募集的 BNB 与一半代币注入流动性池，另一半按出资比例分给支持者；未达目标可退款。";
        d.summaryEn =
            "The founder proved in zero knowledge that they are one of the enrolled creators of earlier tokens, without saying which. The raise and half the supply seed the pool; the other half goes to backers pro rata. A missed target is refunded.";
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Raise
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Add BNB. The call that reaches the target also launches. Anything above the target is returned, so a
    ///         dust contribution sent first cannot make the last backer's transaction fail.
    function contribute() external payable {
        if (launching) revert LaunchInProgress();
        if (block.timestamp >= saleDeadline) revert SaleClosed();
        uint256 amount = targetRaise - raised;
        if (msg.value < amount) amount = msg.value;
        if (amount == 0) revert BadAmount();

        raised += amount;
        contributions[msg.sender] += amount;
        emit Contributed(msg.sender, amount);

        if (raised == targetRaise) _launch();
        if (msg.value > amount) {
            (bool ok,) = msg.sender.call{value: msg.value - amount}("");
            if (!ok) revert TransferFailed();
        }
    }

    /// @notice Take back a contribution after a missed target.
    function refund() external {
        if (launchedAt != 0) revert AlreadyLaunched();
        if (block.timestamp < saleDeadline) revert SaleOpen();
        uint256 amount = contributions[msg.sender];
        if (amount == 0) revert NothingToTake();

        contributions[msg.sender] = 0;
        raised -= amount;
        (bool ok,) = msg.sender.call{value: amount}("");
        if (!ok) revert TransferFailed();
        emit Refunded(msg.sender, amount);
    }

    /// @notice Take the caller's share of the backer half.
    function claim() external {
        if (launchedAt == 0) revert NotLaunched();
        uint256 paid = contributions[msg.sender];
        if (paid == 0 || claimed[msg.sender]) revert NothingToTake();

        claimed[msg.sender] = true;
        uint256 amount = (paid * BACKER_TOKEN) / targetRaise;
        token.safeTransfer(msg.sender, amount);
        emit Claimed(msg.sender, amount);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // The founder's record
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Free the record. Anyone may call, once: after a missed target, or after a launch that is older than
    ///         `probation` and whose pool still holds `minPoolBnb`.
    function freeRecord() external {
        if (recordFreed) revert NothingToTake();
        if (launchedAt == 0) {
            if (block.timestamp < saleDeadline) revert SaleOpen();
        } else {
            // A pool balance can be topped up just before this call: the bar sets a price, it does not remove it.
            if (block.timestamp < launchedAt + probation || IERC20(wbnb).balanceOf(pool) < minPoolBnb) {
                revert RecordStillHeld();
            }
        }
        recordFreed = true;
        registry.free(nullifier);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Launch
    // ─────────────────────────────────────────────────────────────────────────

    function _launch() private {
        IPortalTypes.CreateTaxTokenParams memory p = _buildParams();
        Distribution memory dist = Distribution({
            target: DistributionTarget.EXPLICIT, strategy: address(this), amount: uint128(BACKER_TOKEN), configData: ""
        });
        IPortalTypes.CreatorBuyParams memory noBuy;

        launching = true;
        (address token_, address pool_) = IPortal(hub).launchTaxTokenV2{value: targetRaise}(p, dist, noBuy);
        launching = false;

        launchedAt = block.timestamp;
        token = token_;
        pool = pool_;
        emit Launched(token_, pool_);
    }

    /// @inheritdoc IStrategy
    /// @dev Portal callback during `_launch()`: pull the approved backer half.
    function initializeDistribution(address token_, uint256 amount, bytes calldata, bytes32) external override onlyHub {
        if (!launching || amount != BACKER_TOKEN) revert UnauthorizedDistribution();
        token_.safeTransferFrom(msg.sender, address(this), amount);
        emit FlapDistributionInitialized(token_, amount);
    }

    function _buildParams() private view returns (IPortalTypes.CreateTaxTokenParams memory p) {
        p.name = name;
        p.symbol = symbol;
        p.meta = meta;
        p.totalSupply = TOTAL_SUPPLY;
        p.salt = launchSalt;
        p.poolQuote = targetRaise;
        p.poolToken = POOL_TOKEN;
        p.buyTaxRate = 300;
        p.sellTaxRate = 500;
        p.taxDuration = 30 days;
        p.antiFarmerDuration = 1 days;
        p.feeConfigs = new IPortalTypes.FeeConfig[](1);
        // The founder never needs a claim transaction: Flap pushes the tax to the address the proof named.
        p.feeConfigs[0] = IPortalTypes.FeeConfig({
            feeType: IPortalTypes.FeeSlotType.MARKETING, bps: 10_000, configData: abi.encode(payout)
        });
    }
}
