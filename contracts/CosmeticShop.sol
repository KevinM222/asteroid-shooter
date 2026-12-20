// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// @title CosmeticShop
/// @notice Generic cosmetic-only item shop for Asteroid Shooter (ship skins, lasers, shields,
///         explosions, engine trails, bundles), purchased with earned AST.
/// @dev
///  - AsteroidToken (0xcEFB2484932595ffFC809a27B8A5b106A8E1715A) is standard ERC20 + AccessControl
///    with no burn/burnFrom or permit. Burned AST is transferred directly to BURN_ADDRESS (0x...dEaD).
///  - Each purchase splits AST between BURN_ADDRESS and treasury according to burnBps (default 5000 = 50/50).
///    Odd-wei rounding is deterministic: treasuryAmount = (price * (10_000 - burnBps)) / 10_000,
///    burnAmount = price - treasuryAmount (any remainder goes to burn).
///  - This contract never holds AST or ETH, has no withdrawal functions, no arbitrary external calls,
///    and is not upgradeable.
///  - Equipping items is off-chain per category (localStorage validated against owned[player][itemId])
///    for 0 gas.
contract CosmeticShop is Ownable2Step, ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @notice Dead sink address used for burned AST.
    address public constant BURN_ADDRESS = 0x000000000000000000000000000000000000dEaD;

    /// @notice Basis-points denominator (100% = 10_000).
    uint16 public constant MAX_BPS = 10_000;

    /// @notice Hard cap on distinct item IDs so view loops stay strictly bounded.
    uint256 public constant MAX_ITEMS = 256;

    // Standard cosmetic categories (extensible: any non-zero uint8 is valid)
    uint8 public constant CAT_SHIP = 1;
    uint8 public constant CAT_LASER = 2;
    uint8 public constant CAT_SHIELD = 3;
    uint8 public constant CAT_EXPLOSION = 4;
    uint8 public constant CAT_TRAIL = 5;
    uint8 public constant CAT_BUNDLE = 6;

    IERC20 public immutable astToken;

    /// @notice Recipient of the non-burned portion of AST payments.
    address public treasury;

    /// @notice Share of each purchase burned in basis points (default 5000 = 50% burn / 50% treasury).
    uint16 public burnBps = 5000;

    struct Item {
        uint8 category;
        uint256 price;
        bool active;
    }

    mapping(uint256 => Item) public items;
    mapping(address => mapping(uint256 => bool)) public owned;

    uint256[] private _itemIds;
    mapping(uint256 => bool) private _itemExists;

    event ItemConfigured(uint256 indexed itemId, uint8 indexed category, uint256 price, bool active);
    event ItemPurchased(
        address indexed player,
        uint256 indexed itemId,
        uint8 indexed category,
        uint256 price,
        uint256 burnedAmount,
        uint256 treasuryAmount
    );
    event TreasuryUpdated(address indexed oldTreasury, address indexed newTreasury);
    event BurnBpsUpdated(uint16 oldBurnBps, uint16 newBurnBps);

    error ZeroAddress();
    error InvalidItemId();
    error InvalidCategory();
    error InvalidPrice();
    error ItemLimitReached();
    error ItemInactive(uint256 itemId);
    error AlreadyOwned(address player, uint256 itemId);
    error InvalidTreasury();
    error InvalidBurnBps(uint16 bps);
    error RenounceDisabled();

    /// @param _astToken Deployed AST ERC-20 address on Base.
    /// @param _owner Initial owner (Ownable2Step).
    /// @param _treasury Recipient for the treasury share (required non-zero for default 50/50 split).
    constructor(address _astToken, address _owner, address _treasury) Ownable(_owner) {
        if (_astToken == address(0) || _owner == address(0)) revert ZeroAddress();
        if (_treasury == address(0) || _treasury == address(this)) revert InvalidTreasury();
        astToken = IERC20(_astToken);
        treasury = _treasury;

        // Seed Ship Skins (IDs 1..5; 0 = free Default Cyan off-chain)
        _setItem(1, CAT_SHIP, 25 ether, true);    // Solar Flare (~2 games)
        _setItem(2, CAT_SHIP, 75 ether, true);    // Void Stalker (~5-7 games)
        _setItem(3, CAT_SHIP, 150 ether, true);   // Base Blue (~10-15 games)
        _setItem(4, CAT_SHIP, 300 ether, true);   // Emerald Classic (~20-30 games)
        _setItem(5, CAT_SHIP, 600 ether, true);   // Golden Ace (~40-60 games prestige grind)

        // Seed Laser Styles (IDs 101..104; 0 = free Default Cyan off-chain)
        _setItem(101, CAT_LASER, 15 ether, true);  // Ion Blue (~1-2 games)
        _setItem(102, CAT_LASER, 50 ether, true);  // Twin Red (~4-5 games)
        _setItem(103, CAT_LASER, 120 ether, true); // Plasma Purple (~8-12 games)
        _setItem(104, CAT_LASER, 350 ether, true); // Gold Tracer (~25-35 games)

        // Seed Shield Looks (IDs 201..203; 0 = free Default Halo off-chain)
        _setItem(201, CAT_SHIELD, 20 ether, true);  // Pulse Ring (~1-2 games)
        _setItem(202, CAT_SHIELD, 80 ether, true);  // Hex Grid (~6-8 games)
        _setItem(203, CAT_SHIELD, 250 ether, true); // Flame Aura (~18-25 games)
    }

    /// @notice Purchase a cosmetic item with AST. Caller must approve this contract for item price first.
    function buy(uint256 itemId) external nonReentrant {
        if (itemId == 0) revert InvalidItemId();
        Item memory it = items[itemId];
        if (!it.active || it.price == 0 || it.category == 0) revert ItemInactive(itemId);
        if (owned[msg.sender][itemId]) revert AlreadyOwned(msg.sender, itemId);

        uint256 treasuryAmount = (it.price * (MAX_BPS - burnBps)) / MAX_BPS;
        uint256 burnAmount = it.price - treasuryAmount; // deterministic: odd-wei remainder goes to burn
        if (treasuryAmount > 0 && treasury == address(0)) revert InvalidTreasury();

        // Checks-Effects-Interactions: record ownership before external token transfers.
        owned[msg.sender][itemId] = true;

        if (burnAmount > 0) {
            astToken.safeTransferFrom(msg.sender, BURN_ADDRESS, burnAmount);
        }
        if (treasuryAmount > 0) {
            astToken.safeTransferFrom(msg.sender, treasury, treasuryAmount);
        }
        emit ItemPurchased(msg.sender, itemId, it.category, it.price, burnAmount, treasuryAmount);
    }

    /// @notice Owner configures or updates a cosmetic item (ship skin, laser, shield, trail, bundle, etc.).
    function setItem(uint256 itemId, uint8 category, uint256 price, bool active) external onlyOwner {
        _setItem(itemId, category, price, active);
    }

    /// @notice Owner updates the treasury address (must be non-zero unless burnBps == 10_000).
    function setTreasury(address newTreasury) external onlyOwner {
        if (newTreasury == address(this)) revert InvalidTreasury();
        if (newTreasury == address(0) && burnBps < MAX_BPS) revert InvalidTreasury();
        address old = treasury;
        treasury = newTreasury;
        emit TreasuryUpdated(old, newTreasury);
    }

    /// @notice Owner updates the burn share in basis points (0..10_000; default 5000 = 50% burn / 50% treasury).
    function setBurnBps(uint16 newBurnBps) external onlyOwner {
        if (newBurnBps > MAX_BPS) revert InvalidBurnBps(newBurnBps);
        if (newBurnBps < MAX_BPS && treasury == address(0)) revert InvalidTreasury();
        uint16 old = burnBps;
        burnBps = newBurnBps;
        emit BurnBpsUpdated(old, newBurnBps);
    }

    /// @notice Disabled to prevent accidental loss of shop administration.
    function renounceOwnership() public view override onlyOwner {
        revert RenounceDisabled();
    }

    /// @notice Returns category, price (in AST wei), and active flag for an item ID.
    function itemInfo(uint256 itemId) external view returns (uint8 category, uint256 price, bool active) {
        Item memory it = items[itemId];
        return (it.category, it.price, it.active);
    }

    /// @notice Returns all item IDs owned by player (bounded by MAX_ITEMS).
    function ownedItems(address player) external view returns (uint256[] memory) {
        uint256 len = _itemIds.length;
        uint256 count = 0;
        for (uint256 i = 0; i < len; i++) {
            if (owned[player][_itemIds[i]]) count++;
        }
        uint256[] memory out = new uint256[](count);
        uint256 j = 0;
        for (uint256 i = 0; i < len; i++) {
            uint256 id = _itemIds[i];
            if (owned[player][id]) out[j++] = id;
        }
        return out;
    }

    /// @notice Returns item IDs in a specific category owned by player.
    function ownedItemsByCategory(address player, uint8 category) external view returns (uint256[] memory) {
        uint256 len = _itemIds.length;
        uint256 count = 0;
        for (uint256 i = 0; i < len; i++) {
            uint256 id = _itemIds[i];
            if (owned[player][id] && items[id].category == category) count++;
        }
        uint256[] memory out = new uint256[](count);
        uint256 j = 0;
        for (uint256 i = 0; i < len; i++) {
            uint256 id = _itemIds[i];
            if (owned[player][id] && items[id].category == category) out[j++] = id;
        }
        return out;
    }

    /// @notice Returns all configured item IDs.
    function allItemIds() external view returns (uint256[] memory) {
        return _itemIds;
    }

    function _setItem(uint256 itemId, uint8 category, uint256 price, bool active) internal {
        if (itemId == 0) revert InvalidItemId();
        if (category == 0) revert InvalidCategory();
        if (active && price == 0) revert InvalidPrice();
        if (!_itemExists[itemId]) {
            if (_itemIds.length >= MAX_ITEMS) revert ItemLimitReached();
            _itemExists[itemId] = true;
            _itemIds.push(itemId);
        }
        items[itemId] = Item({category: category, price: price, active: active});
        emit ItemConfigured(itemId, category, price, active);
    }
}
