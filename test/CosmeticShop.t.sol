// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {AsteroidToken} from "../contracts/AsteroidToken.sol";
import {CosmeticShop} from "../contracts/CosmeticShop.sol";

contract CosmeticShopTest is Test {
    AsteroidToken ast;
    CosmeticShop shop;

    address owner = makeAddr("owner");
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");
    address treasury = makeAddr("treasury");
    address treasury2 = makeAddr("treasury2");

    function setUp() public {
        vm.startPrank(owner);
        ast = new AsteroidToken();
        shop = new CosmeticShop(address(ast), owner, treasury); // default 5000 bps = 50% burn / 50% treasury
        ast.mint(alice, 5_000 ether);
        vm.stopPrank();
    }

    function test_InitialCatalogAndDefaultSplit() public view {
        assertEq(shop.burnBps(), 5000);
        assertEq(shop.treasury(), treasury);
        assertEq(shop.owner(), owner);
        assertEq(shop.allItemIds().length, 12);

        (uint8 c1, uint256 p1, bool a1) = shop.itemInfo(1);
        assertEq(c1, shop.CAT_SHIP()); assertEq(p1, 25 ether); assertTrue(a1);

        (uint8 c5, uint256 p5, bool a5) = shop.itemInfo(5);
        assertEq(c5, shop.CAT_SHIP()); assertEq(p5, 600 ether); assertTrue(a5);

        (uint8 c101, uint256 p101, bool a101) = shop.itemInfo(101);
        assertEq(c101, shop.CAT_LASER()); assertEq(p101, 15 ether); assertTrue(a101);

        (uint8 c201, uint256 p201, bool a201) = shop.itemInfo(201);
        assertEq(c201, shop.CAT_SHIELD()); assertEq(p201, 20 ether); assertTrue(a201);
    }

    function test_BuyDefault5050Split() public {
        uint256 price = 25 ether;
        uint256 expectedBurn = 12.5 ether;
        uint256 expectedTreasury = 12.5 ether;

        vm.startPrank(alice);
        ast.approve(address(shop), price);
        vm.expectEmit(true, true, true, true);
        emit CosmeticShop.ItemPurchased(alice, 1, shop.CAT_SHIP(), price, expectedBurn, expectedTreasury);
        shop.buy(1);
        vm.stopPrank();

        assertTrue(shop.owned(alice, 1));
        assertEq(ast.balanceOf(shop.BURN_ADDRESS()), expectedBurn);
        assertEq(ast.balanceOf(treasury), expectedTreasury);
        assertEq(ast.balanceOf(address(shop)), 0);
    }

    function test_OddWeiRoundingRemainderGoesToBurn() public {
        uint8 catShip = shop.CAT_SHIP();
        vm.prank(owner);
        shop.setItem(90, catShip, 3, true); // 3 wei at 5000 bps -> treasury=1, burn=2

        vm.startPrank(alice);
        ast.approve(address(shop), 3);
        vm.expectEmit(true, true, true, true);
        emit CosmeticShop.ItemPurchased(alice, 90, catShip, 3, 2, 1);
        shop.buy(90);
        vm.stopPrank();

        assertEq(ast.balanceOf(shop.BURN_ADDRESS()), 2);
        assertEq(ast.balanceOf(treasury), 1);
    }

    function test_CustomSplitFullBurnAndFullTreasury() public {
        // 100% burn mode
        vm.prank(owner);
        shop.setBurnBps(10_000);

        vm.startPrank(alice);
        ast.approve(address(shop), 500 ether);
        shop.buy(101); // 15 AST -> 100% burn
        vm.stopPrank();

        assertEq(ast.balanceOf(shop.BURN_ADDRESS()), 15 ether);
        assertEq(ast.balanceOf(treasury), 0);

        // 0% burn (100% treasury) with updated treasury2
        vm.startPrank(owner);
        shop.setTreasury(treasury2);
        shop.setBurnBps(0);
        vm.stopPrank();

        vm.prank(alice);
        shop.buy(201); // 20 AST -> 100% treasury2
        assertEq(ast.balanceOf(shop.BURN_ADDRESS()), 15 ether);
        assertEq(ast.balanceOf(treasury2), 20 ether);
    }

    function test_BuyAcrossAllCategoriesAndAddFutureCategory() public {
        uint8 catExp = shop.CAT_EXPLOSION();
        vm.prank(owner);
        shop.setItem(301, catExp, 90 ether, true);

        vm.startPrank(alice);
        ast.approve(address(shop), 150 ether);
        shop.buy(1);   // 25 AST ship
        shop.buy(101); // 15 AST laser
        shop.buy(201); // 20 AST shield
        shop.buy(301); // 90 AST explosion
        vm.stopPrank();

        assertEq(shop.ownedItems(alice).length, 4);
        assertEq(shop.ownedItemsByCategory(alice, shop.CAT_SHIP()).length, 1);
        assertEq(shop.ownedItemsByCategory(alice, shop.CAT_LASER()).length, 1);
        assertEq(shop.ownedItemsByCategory(alice, shop.CAT_SHIELD()).length, 1);
        assertEq(shop.ownedItemsByCategory(alice, catExp).length, 1);
        assertEq(ast.balanceOf(shop.BURN_ADDRESS()), 75 ether);
        assertEq(ast.balanceOf(treasury), 75 ether);
    }

    function test_RevertInsufficientAllowance() public {
        vm.startPrank(alice);
        ast.approve(address(shop), 24 ether);
        vm.expectRevert();
        shop.buy(1);
        vm.stopPrank();
        assertFalse(shop.owned(alice, 1));
    }

    function test_RevertInsufficientBalance() public {
        vm.startPrank(bob);
        ast.approve(address(shop), 25 ether);
        vm.expectRevert();
        shop.buy(1);
        vm.stopPrank();
        assertFalse(shop.owned(bob, 1));
    }

    function test_RevertDoubleBuy() public {
        vm.startPrank(alice);
        ast.approve(address(shop), 50 ether);
        shop.buy(1);
        vm.expectRevert(abi.encodeWithSelector(CosmeticShop.AlreadyOwned.selector, alice, 1));
        shop.buy(1);
        vm.stopPrank();
    }

    function test_RevertInactiveOrInvalidItem() public {
        uint8 catShip = shop.CAT_SHIP();
        vm.prank(owner);
        shop.setItem(1, catShip, 25 ether, false);

        vm.startPrank(alice);
        ast.approve(address(shop), 100 ether);

        vm.expectRevert(abi.encodeWithSelector(CosmeticShop.ItemInactive.selector, 1));
        shop.buy(1);

        vm.expectRevert(abi.encodeWithSelector(CosmeticShop.ItemInactive.selector, 999));
        shop.buy(999);

        vm.expectRevert(CosmeticShop.InvalidItemId.selector);
        shop.buy(0);
        vm.stopPrank();
    }

    function test_OwnerOnlyBoundsAndTwoStepTransfer() public {
        uint8 catShip = shop.CAT_SHIP();
        vm.prank(alice);
        vm.expectRevert();
        shop.setItem(6, catShip, 300 ether, true);

        vm.prank(alice);
        vm.expectRevert();
        shop.setTreasury(alice);

        vm.prank(alice);
        vm.expectRevert();
        shop.setBurnBps(2500);

        vm.startPrank(owner);
        vm.expectRevert(abi.encodeWithSelector(CosmeticShop.InvalidBurnBps.selector, 10_001));
        shop.setBurnBps(10_001);

        vm.expectRevert(CosmeticShop.InvalidTreasury.selector);
        shop.setTreasury(address(0)); // not allowed while burnBps < 10_000

        vm.expectRevert(CosmeticShop.InvalidTreasury.selector);
        shop.setTreasury(address(shop));

        vm.expectRevert(CosmeticShop.InvalidItemId.selector);
        shop.setItem(0, catShip, 10 ether, true);

        vm.expectRevert(CosmeticShop.InvalidCategory.selector);
        shop.setItem(6, 0, 10 ether, true);

        vm.expectRevert(CosmeticShop.InvalidPrice.selector);
        shop.setItem(6, catShip, 0, true);

        vm.expectRevert(CosmeticShop.RenounceDisabled.selector);
        shop.renounceOwnership();

        shop.transferOwnership(bob);
        vm.stopPrank();
        assertEq(shop.owner(), owner);
        vm.prank(bob);
        shop.acceptOwnership();
        assertEq(shop.owner(), bob);
    }

    function testFuzz_SplitAlwaysSumsToPriceAndRemainderGoesToBurn(uint16 bps, uint96 rawPrice) public {
        bps = uint16(bound(bps, 0, 10_000));
        uint256 price = bound(uint256(rawPrice), 1, 500 ether);

        vm.startPrank(owner);
        shop.setBurnBps(bps);
        shop.setItem(77, 1, price, true);
        vm.stopPrank();

        vm.startPrank(alice);
        ast.approve(address(shop), price);
        shop.buy(77);
        vm.stopPrank();

        uint256 burned = ast.balanceOf(shop.BURN_ADDRESS());
        uint256 treas = ast.balanceOf(treasury);
        assertEq(burned + treas, price);
        // Treasury rounds down, so burn >= exact floor(price * bps / 10_000)
        assertGe(burned, (price * bps) / 10_000);
        assertEq(ast.balanceOf(address(shop)), 0);
    }
}
