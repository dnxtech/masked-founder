// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IPortalTypes} from "src/flap/IPortal.sol";
import {Distribution} from "src/flap/Distribution.sol";
import {IStrategy} from "src/flap/IStrategy.sol";
import {ILauncherFactory} from "src/flap/ILauncher.sol";
import {IFlapCurve} from "../../contracts/interfaces/IFlapCurve.sol";

/// @dev Stands in for the Groth16 verifier so unit tests can use made-up proof points.
contract MockVerifier {
    bool public ok = true;

    function setOk(bool ok_) external {
        ok = ok_;
    }

    function verifyProof(uint256[2] calldata, uint256[2][2] calldata, uint256[2] calldata, uint256[4] calldata, uint256)
        external
        view
        returns (bool)
    {
        return ok;
    }
}

contract MockCurve {
    mapping(address => IFlapCurve.TokenState) internal states;

    function set(address token, uint8 status, uint256 reserve) external {
        states[token].status = status;
        states[token].reserve = reserve;
    }

    function getTokenV8Safe(address token) external view returns (IFlapCurve.TokenState memory s) {
        s = states[token];
        require(s.status != 0, "TokenNotFound");
    }
}

contract MockToken is ERC20 {
    constructor(address to, uint256 supply) ERC20("Mock", "MCK") {
        _mint(to, supply);
    }
}

/// @dev Only what the factory and launcher touch. Etched at the real Portal address in unit tests.
contract MockPortal {
    mapping(bytes32 salt => address) public locker;
    address public lastPayout;
    address public wbnb;

    function setWbnb(address wbnb_) external {
        wbnb = wbnb_;
    }

    function SALT_LOCK_FEE() external pure returns (uint256) {
        return 0.005 ether;
    }

    function newLauncher(address factory, bytes calldata data) external payable returns (address) {
        return ILauncherFactory(factory).newLauncher{value: msg.value}(msg.sender, data);
    }

    function lockSalt(bytes32 salt, uint8) external payable {
        require(msg.value == 0.005 ether, "fee");
        require(locker[salt] == address(0), "locked");
        locker[salt] = msg.sender;
    }

    /// @dev Lets a test reach the registry's own replay guard.
    function unlock(bytes32 salt) external {
        delete locker[salt];
    }

    function launchTaxTokenV2(
        IPortalTypes.CreateTaxTokenParams calldata p,
        Distribution calldata d,
        IPortalTypes.CreatorBuyParams calldata
    ) external payable returns (address token, address pool) {
        require(locker[p.salt] == msg.sender, "salt");
        require(msg.value == p.poolQuote, "value");
        lastPayout = abi.decode(p.feeConfigs[0].configData, (address));
        MockToken t = new MockToken(address(this), p.totalSupply);
        t.approve(d.strategy, d.amount);
        IStrategy(d.strategy).initializeDistribution(address(t), d.amount, d.configData, p.salt);
        require(t.allowance(address(this), d.strategy) == 0, "not pulled");
        pool = address(uint160(uint256(keccak256(abi.encode(p.salt)))));
        MockToken(wbnb).transfer(pool, msg.value);
        return (address(t), pool);
    }
}
