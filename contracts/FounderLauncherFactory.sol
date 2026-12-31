// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ISemaphore} from "@semaphore-protocol/contracts/interfaces/ISemaphore.sol";
import {LauncherFactoryBase} from "src/flap/LauncherFactoryBase.sol";
import {LauncherDataSchema, FieldDescriptor} from "src/flap/IVaultSchemas.sol";
import {FounderRegistry} from "./FounderRegistry.sol";
import {FounderLauncher, LaunchConfig} from "./FounderLauncher.sol";

/// @title FounderLauncherFactory
/// @notice A Flap Pool Launch factory ("lf-v1") that opens a raise only for someone who proves they are an enrolled
///         founder. Call it through `Portal.newLauncher{value: SALT_LOCK_FEE}(factory, abi.encode(config, proof))`.
///         Anyone may send that call, so the founder's new address needs no gas; the proof fixes every field.
/// @dev Unaudited and not enabled by Flap: it runs on testnet, and mainnet's Portal rejects it.
contract FounderLauncherFactory is LauncherFactoryBase {
    FounderRegistry public immutable registry;
    address public immutable wbnb;
    /// @notice Smallest raise accepted. Flap rejects a launch whose pool is under its floor, so a smaller raise
    ///         could only end in refunds.
    uint256 public immutable minTarget;
    uint256 public immutable probation;
    uint256 public immutable minPoolBnb;

    address[] internal opened;

    event RaiseOpened(address indexed launcher, uint256 indexed nullifier, uint256 founders, address payout);

    error BadConfig();
    error ProofExpired();
    error NotUpgradeable();

    constructor(FounderRegistry registry_, address wbnb_, uint256 minTarget_, uint256 probation_, uint256 minPoolBnb_) {
        registry = registry_;
        wbnb = wbnb_;
        minTarget = minTarget_;
        probation = probation_;
        minPoolBnb = minPoolBnb_;
    }

    /// @notice The value a founder's proof must sign to open exactly this raise here.
    function messageFor(LaunchConfig calldata c) external view returns (uint256) {
        return _message(c);
    }

    function _message(LaunchConfig memory c) internal view returns (uint256) {
        return uint256(keccak256(abi.encode(block.chainid, address(this), c)));
    }

    function _newLauncher(address, bytes calldata data) internal override returns (address launcher) {
        (LaunchConfig memory c, ISemaphore.SemaphoreProof memory proof) =
            abi.decode(data, (LaunchConfig, ISemaphore.SemaphoreProof));
        if (block.timestamp > c.openBy) revert ProofExpired();
        if (
            c.payout == address(0) || c.targetRaise < minTarget || c.saleDuration < 10 minutes
                || c.saleDuration > 30 days || c.salt == bytes32(0)
        ) revert BadConfig();

        launcher = address(
            new FounderLauncher{value: msg.value}(
                FounderLauncher.Setup({
                    hub: _getHub(),
                    wbnb: wbnb,
                    registry: registry,
                    nullifier: proof.nullifier,
                    crowd: registry.activeMembers(),
                    probation: probation,
                    minPoolBnb: minPoolBnb
                }),
                c
            )
        );
        // Checked after the deployment so the record can name its holder; a bad proof reverts the whole call.
        registry.take(proof, _message(c), launcher);
        opened.push(launcher);
        emit RaiseOpened(launcher, proof.nullifier, registry.activeMembers(), c.payout);
    }

    function launchers() external view returns (address[] memory) {
        return opened;
    }

    /// @notice Launchers cannot be upgraded.
    function upgradeVaultImplementation(address) external view override onlyGuardian {
        revert NotUpgradeable();
    }

    function launcherDataSchema() external pure override returns (LauncherDataSchema memory schema) {
        schema.description =
            "Masked founder raise: opens only with a zero-knowledge proof that the sender's client is an enrolled creator of an earlier token. Build the data with the project's page; it cannot be typed by hand.";
        schema.isArray = false;
        schema.fields = new FieldDescriptor[](1);
        schema.fields[0] = FieldDescriptor({
            name: "data", fieldType: "bytes", description: "abi.encode(LaunchConfig, SemaphoreProof)", decimals: 0
        });
    }
}
