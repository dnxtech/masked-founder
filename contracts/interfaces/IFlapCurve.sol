// SPDX-License-Identifier: MIT
pragma solidity ^0.8.13;

/// @notice The part of Flap's bonding-curve Portal this project reads (a different contract from the Pool Launch
///         Portal). Layout from https://docs.flap.sh/en/flap/v2/developers/bonding-curve
interface IFlapCurve {
    /// @dev `status`: 1 tradable on the curve, 4 listed on a DEX.
    struct TokenState {
        uint8 status;
        uint256 reserve;
        uint256 circulatingSupply;
        uint256 price;
        uint8 tokenVersion;
        uint256 r;
        uint256 h;
        uint256 k;
        uint256 dexSupplyThresh;
        address quoteTokenAddress;
        bool nativeToQuoteSwapEnabled;
        bytes32 extensionID;
        uint256 buyTaxRate;
        uint256 sellTaxRate;
        address pool;
        uint256 progress;
        uint8 lpFeeProfile;
        uint8 dexId;
    }

    function getTokenV8Safe(address token) external view returns (TokenState memory state);
}
