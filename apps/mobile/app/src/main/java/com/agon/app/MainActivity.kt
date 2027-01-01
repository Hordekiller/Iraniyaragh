package com.agon.app

import android.os.Bundle
import android.content.Intent
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.ShoppingCart
import androidx.compose.material.icons.filled.Storefront
import androidx.compose.material.icons.outlined.Home
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.ShoppingCart
import androidx.compose.material.icons.outlined.Storefront
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.LayoutDirection
import androidx.activity.viewModels
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import com.agon.app.data.ThemeMode
import com.agon.app.data.toPersian
import com.agon.app.ui.screens.AccountScreen
import com.agon.app.ui.screens.ProjectListsScreen
import com.agon.app.ui.screens.TradeScreen
import com.agon.app.ui.screens.CreditStatementScreen
import com.agon.app.ui.screens.CompareScreen
import com.agon.app.ui.screens.ArticleDetailScreen
import com.agon.app.ui.screens.ArticlesScreen
import com.agon.app.ui.screens.AuthScreen
import com.agon.app.ui.screens.CartScreen
import com.agon.app.ui.screens.CheckoutScreen
import com.agon.app.ui.screens.CreditInvoicesScreen
import com.agon.app.ui.screens.CustomDoorScreen
import com.agon.app.ui.screens.DoorPaymentResultScreen
import com.agon.app.ui.screens.HomeScreen
import com.agon.app.ui.screens.NotificationsScreen
import com.agon.app.ui.screens.OrderDetailScreen
import com.agon.app.ui.screens.OrdersScreen
import com.agon.app.ui.screens.ProductDetailScreen
import com.agon.app.ui.screens.ReturnsScreen
import com.agon.app.ui.screens.ReviewsScreen
import com.agon.app.ui.screens.SearchScreen
import com.agon.app.ui.screens.SettingsScreen
import com.agon.app.ui.screens.ShopScreen
import com.agon.app.ui.screens.SupportAboutScreen
import com.agon.app.ui.screens.SupportChatScreen
import com.agon.app.ui.screens.WishlistScreen
import com.agon.app.ui.theme.IraniyaraghAppTheme
import com.agon.app.ui.theme.IraniyaraghTheme
import com.agon.app.viewmodel.AppViewModel

class MainActivity : ComponentActivity() {
    private val vm: AppViewModel by viewModels()

    private fun Intent.paymentLink() = dataString.takeIf { action == Intent.ACTION_VIEW }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        vm.browserReturn.newLink(intent.paymentLink())
    }

    override fun onSaveInstanceState(outState: Bundle) {
        outState.putString("paymentOrder", vm.browserReturn.orderId ?: vm.requestedPaymentReturnOrder)
        super.onSaveInstanceState(outState)
    }

    override fun onResume() {
        super.onResume()
        vm.browserReturn.take()?.let(vm::receivePaymentReturn)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        vm.browserReturn.created(
            restoring = savedInstanceState != null,
            savedOrder = savedInstanceState?.getString("paymentOrder"),
            launchLink = intent?.paymentLink(),
        )
        setContent {
            val darkTheme = when (vm.themeMode) {
                ThemeMode.SYSTEM -> isSystemInDarkTheme()
                ThemeMode.DARK -> true
                ThemeMode.LIGHT -> false
            }

            LaunchedEffect(darkTheme) {
                val bars = androidx.core.view.WindowCompat.getInsetsController(window, window.decorView)
                bars.isAppearanceLightStatusBars = !darkTheme
                if (android.os.Build.VERSION.SDK_INT >= 26) bars.isAppearanceLightNavigationBars = !darkTheme
            }
            CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
                IraniyaraghAppTheme(darkTheme = darkTheme) {
                    IraniyaraghApp(vm = vm)
                }
            }
        }
    }
}

private data class BottomNavTab(
    val route: String,
    val labelFa: String,
    val selectedIcon: ImageVector,
    val unselectedIcon: ImageVector,
)

private val primaryTabs = listOf(
    BottomNavTab("home", "خانه", Icons.Filled.Home, Icons.Outlined.Home),
    BottomNavTab("shop", "فروشگاه", Icons.Filled.Storefront, Icons.Outlined.Storefront),
    BottomNavTab("search", "جستجو", Icons.Filled.Search, Icons.Outlined.Search),
    BottomNavTab("cart", "سبد خرید", Icons.Filled.ShoppingCart, Icons.Outlined.ShoppingCart),
    BottomNavTab("account", "حساب کاربری", Icons.Filled.Person, Icons.Outlined.Person),
)

@Composable
fun IraniyaraghApp(vm: AppViewModel) {
    val navController = rememberNavController()
    val snackbarHostState = remember { SnackbarHostState() }
    val navBackStackEntry by navController.currentBackStackEntryAsState()
    val currentRoute = navBackStackEntry?.destination?.route

    val showBottomBar = currentRoute in primaryTabs.map { it.route }

    LaunchedEffect(vm.requestedPaymentReturnOrder, vm.userProfile.isLoggedIn) {
        val returned = vm.requestedPaymentReturnOrder
        if (returned != null && vm.userProfile.isLoggedIn) {
            val currentOrder = navBackStackEntry?.arguments?.getString("orderId")
            if (vm.doors.recognizesPayment(returned)) {
                if (currentRoute == "door_payment_result/{orderId}" && currentOrder == returned) {
                    vm.doors.refreshPaymentResult(returned, showInResult = true)
                } else {
                    navController.navigate("door_payment_result/$returned") { launchSingleTop = true }
                }
            } else if (currentRoute == "order_detail/{orderId}" && currentOrder == returned) {
                vm.loadOrder(returned)
            } else {
                navController.navigate("order_detail/$returned") { launchSingleTop = true }
            }
            vm.acknowledgePaymentReturn()
        } else if (returned != null) {
            vm.showMessage("برای بررسی نتیجه پرداخت وارد همان حساب کاربری شوید.")
        }
    }

    LaunchedEffect(vm.transientMessage) {
        val msg = vm.transientMessage
        if (msg != null) {
            snackbarHostState.showSnackbar(msg)
            vm.clearTransientMessage()
        }
    }

    Scaffold(
        modifier = Modifier.fillMaxSize(),
        snackbarHost = { SnackbarHost(hostState = snackbarHostState) },
        bottomBar = {
            AnimatedVisibility(
                visible = showBottomBar,
                enter = slideInVertically { it } + fadeIn(),
                exit = slideOutVertically { it } + fadeOut(),
            ) {
                IraniyaraghBottomBar(
                    navController = navController,
                    currentRoute = currentRoute,
                    cartBadge = vm.cartBadgeCount,
                    unreadNotifs = vm.unreadNotificationCount,
                )
            }
        },
    ) { innerPadding ->
        NavHost(
            navController = navController,
            startDestination = "home",
            modifier = Modifier.padding(innerPadding).consumeWindowInsets(innerPadding),
        ) {
            composable("home") {
                HomeScreen(
                    vm = vm,
                    onNavigateToSearch = { navigatePrimaryTab(navController, "search") },
                    onNavigateToShopCategory = { catId ->
                        vm.openCategoryInShop(catId)
                        navigatePrimaryTab(navController, "shop")
                    },
                    onNavigateToProduct = { pid -> navController.navigate("product/$pid") },
                    onNavigateToCustomDoor = { navController.navigate("custom_door") },
                    onNavigateToNotifications = { navController.navigate("notifications") },
                    onNavigateToArticle = { aid -> navController.navigate("article/$aid") },
                    onChat = { navController.navigate("chat") },
                    onNavigateToArticlesList = { navController.navigate("articles") },
                )
            }

            composable("shop") {
                ShopScreen(
                    vm = vm,
                    onNavigateToProduct = { pid -> navController.navigate("product/$pid") },
                )
            }

            composable("search") {
                SearchScreen(
                    vm = vm,
                    onNavigateToProduct = { pid -> navController.navigate("product/$pid") },
                    onNavigateToShopCategory = { catId ->
                        vm.openCategoryInShop(catId)
                        navigatePrimaryTab(navController, "shop")
                    },
                )
            }

            composable("cart") {
                CartScreen(
                    vm = vm,
                    onNavigateToProduct = { pid -> navController.navigate("product/$pid") },
                    onNavigateToShop = { navigatePrimaryTab(navController, "shop") },
                    onNavigateToCheckout = { navController.navigate("checkout") },
                    onNavigateToProjects = { vm.planner.discardSelection(); navController.navigate("projects") },
                )
            }

            composable("account") {
                AccountScreen(
                    vm = vm,
                    onNavigateToAuth = { navController.navigate("auth") },
                    onNavigateToOrders = { tab -> navController.navigate("orders/$tab") },
                    onNavigateToWishlist = { navController.navigate("wishlist") },
                    onNavigateToCreditInvoices = { navController.navigate("credit_invoices") },
                    onNavigateToReturns = { navController.navigate("returns") },
                    onNavigateToNotifications = { navController.navigate("notifications") },
                    onNavigateToArticles = { navController.navigate("articles") },
                    onNavigateToSettings = { navController.navigate("settings") },
                    onChat = { navController.navigate("chat") },
                    onNavigateToSupport = { navController.navigate("support") },
                    onNavigateToProjects = { vm.planner.discardSelection(); navController.navigate("projects") },
                    onNavigateToComparison = { navController.navigate("compare") },
                    onNavigateToTrade = { navController.navigate("trade") },
                    onNavigateToStatement = { navController.navigate("credit_statement") },
                )
            }

            composable(
                route = "product/{productId}",
                arguments = listOf(navArgument("productId") { type = NavType.StringType }),
            ) { entry ->
                val pid = entry.arguments?.getString("productId") ?: "p1"
                ProductDetailScreen(
                    productId = pid,
                    vm = vm,
                    onBack = { navController.popBackStack() },
                    onNavigateToProduct = { nextId -> navController.navigate("product/$nextId") },
                    onNavigateToReviews = { revPid -> navController.navigate("reviews/$revPid") },
                    onOpenComparison = { navController.navigate("compare") },
                    onAddToProject = { navController.navigate("projects") },
                )
            }

            composable("custom_door") {
                CustomDoorScreen(
                    vm = vm,
                    onBack = { navController.popBackStack() },
                    onViewCustomOrders = { navController.navigate("orders/1") },
                    onLogin = { navController.navigate("auth") },
                )
            }

            composable("checkout") {
                CheckoutScreen(
                    vm = vm,
                    onBack = { navController.popBackStack() },
                    onNavigateToAuth = { navController.navigate("auth") },
                    onOrderCreated = { id ->
                        navController.navigate("order_detail/$id") { popUpTo("checkout") { inclusive = true } }
                    },
                    onOpenOrders = { navController.navigate("orders/0") },
                )
            }

            composable("auth") {
                AuthScreen(
                    vm = vm,
                    onBack = { navController.popBackStack() },
                    onAuthSuccess = { navController.popBackStack() },
                )
            }

            composable(
                route = "orders/{initialTab}",
                arguments = listOf(navArgument("initialTab") { type = NavType.IntType }),
            ) { entry ->
                val tab = entry.arguments?.getInt("initialTab") ?: 0
                OrdersScreen(
                    vm = vm,
                    initialTab = tab,
                    onBack = { navController.popBackStack() },
                    onNavigateToOrderDetail = { oid -> navController.navigate("order_detail/$oid") },
                    onNavigateToNewCustomDoor = { navController.navigate("custom_door") },
                )
            }

            composable("custom_door_orders") {
                OrdersScreen(
                    vm = vm,
                    initialTab = 1,
                    onBack = { navController.popBackStack() },
                    onNavigateToOrderDetail = { oid -> navController.navigate("order_detail/$oid") },
                    onNavigateToNewCustomDoor = { navController.navigate("custom_door") },
                )
            }

            composable(
                route = "door_payment_result/{orderId}",
                arguments = listOf(navArgument("orderId") { type = NavType.StringType }),
            ) { entry ->
                DoorPaymentResultScreen(
                    orderId = entry.arguments?.getString("orderId").orEmpty(),
                    vm = vm,
                    onBack = { navController.popBackStack() },
                )
            }

            composable(
                route = "order_detail/{orderId}",
                arguments = listOf(navArgument("orderId") { type = NavType.StringType }),
            ) { entry ->
                val oid = entry.arguments?.getString("orderId").orEmpty()
                OrderDetailScreen(
                    orderId = oid,
                    vm = vm,
                    onBack = { navController.popBackStack() },
                    onNavigateToInvoices = { navController.navigate("credit_invoices?orderId=${android.net.Uri.encode(oid)}") },
                    onNavigateToCart = { navigatePrimaryTab(navController,"cart") },
                )
            }

            composable("credit_invoices?orderId={orderId}", arguments = listOf(
                navArgument("orderId") { type = NavType.StringType; nullable = true; defaultValue = null },
            )) { entry ->
                CreditInvoicesScreen(
                    vm = vm,
                    onBack = { navController.popBackStack() },
                    orderId = entry.arguments?.getString("orderId"),
                )
            }

            composable("notifications") {
                NotificationsScreen(
                    vm = vm,
                    onBack = { navController.popBackStack() },
                    onDeepLink = { route ->
                        if (route == "shop") {
                            navigatePrimaryTab(navController, "shop")
                        } else {
                            navController.navigate(route)
                        }
                    },
                )
            }

            composable("projects") {
                ProjectListsScreen(vm,onBack={navController.popBackStack()},
                    onLogin={navController.navigate("auth")},onCart={navigatePrimaryTab(navController,"cart")},
                    onShop={vm.planner.discardSelection(); navigatePrimaryTab(navController,"shop")},
                    onProduct={navController.navigate("product/${android.net.Uri.encode(it)}")})
            }
            composable("credit_statement") {
                CreditStatementScreen(vm,onBack={navController.popBackStack()},onLogin={navController.navigate("auth")},
                    onOrder={navController.navigate("order_detail/${android.net.Uri.encode(it)}")})
            }
            composable("trade") {
                TradeScreen(vm,onBack={navController.popBackStack()},onLogin={navController.navigate("auth")},
                    onCart={navigatePrimaryTab(navController,"cart")})
            }
            composable("compare") {
                CompareScreen(vm,onBack={navController.popBackStack()},onShop={navigatePrimaryTab(navController,"shop")},
                    onProduct={navController.navigate("product/${android.net.Uri.encode(it)}")})
            }
            composable("wishlist") {
                WishlistScreen(
                    vm = vm,
                    onBack = { navController.popBackStack() },
                    onNavigateToProduct = { pid -> navController.navigate("product/$pid") },
                    onNavigateToShop = { navigatePrimaryTab(navController, "shop") },
                )
            }

            composable(
                route = "reviews/{productId}",
                arguments = listOf(navArgument("productId") { type = NavType.StringType }),
            ) { entry ->
                val pid = entry.arguments?.getString("productId") ?: "p1"
                ReviewsScreen(
                    productId = pid,
                    vm = vm,
                    onBack = { navController.popBackStack() },
                )
            }

            composable("returns") {
                ReturnsScreen(
                    onChat = { navController.navigate("chat") },
                    vm = vm,
                    onBack = { navController.popBackStack() },
                )
            }

            composable("articles") {
                ArticlesScreen(
                    vm = vm,
                    onBack = { navController.popBackStack() },
                    onChat = { navController.navigate("chat") },
                    onOpenArticle = { aid -> navController.navigate("article/$aid") },
                )
            }

            composable(
                route = "article/{articleId}",
                arguments = listOf(navArgument("articleId") { type = NavType.StringType }),
            ) { entry ->
                val aid = entry.arguments?.getString("articleId") ?: "art1"
                ArticleDetailScreen(
                    articleId = aid,
                    onChat = { navController.navigate("chat/article") },
                    vm = vm,
                    onBack = { navController.popBackStack() },
                    onNavigateToProduct = { pid -> navController.navigate("product/$pid") },
                )
            }

            composable("settings") {
                SettingsScreen(
                    vm = vm,
                    onBack = { navController.popBackStack() },
                    onTriggerAuthScreen = { navController.navigate("auth") },
                )
            }

            composable("chat") {
                SupportChatScreen(vm, null, { navController.popBackStack() }, { navController.navigate("auth") })
            }
            composable("chat/article") {
                SupportChatScreen(vm, vm.articleDetails?.titleFa, { navController.popBackStack() }, { navController.navigate("auth") })
            }
            composable("support") {
                SupportAboutScreen(
                    onChat = { navController.navigate("chat") },
                    vm = vm,
                    onBack = { navController.popBackStack() },
                )
            }
        }
    }
}

private fun navigatePrimaryTab(navController: NavHostController, route: String) {
    navController.navigate(route) {
        popUpTo(navController.graph.findStartDestination().id) {
            saveState = true
        }
        launchSingleTop = true
        restoreState = true
    }
}

@Composable
private fun IraniyaraghBottomBar(
    navController: NavHostController,
    currentRoute: String?,
    cartBadge: Int,
    unreadNotifs: Int,
) {
    val brandColors = IraniyaraghTheme.brandColors
    NavigationBar(
        containerColor = MaterialTheme.colorScheme.surface,
    ) {
        // Because LocalLayoutDirection is RTL, items render from Right to Left:
        // خانه -> فروشگاه -> جستجو -> سبد خرید -> حساب کاربری
        primaryTabs.forEach { tab ->
            val selected = currentRoute == tab.route
            val badgeDescription = when {
                tab.route == "cart" && cartBadge > 0 -> "${cartBadge.toPersian()} ردیف کالا در سبد خرید"
                tab.route == "account" && unreadNotifs > 0 -> "${unreadNotifs.toPersian()} اعلان خوانده‌نشده"
                else -> null
            }
            NavigationBarItem(
                modifier = if (badgeDescription == null) Modifier else Modifier.semantics {
                    stateDescription = badgeDescription
                },
                selected = selected,
                onClick = { navigatePrimaryTab(navController, tab.route) },
                icon = {
                    BadgedBox(
                        badge = {
                            when {
                                tab.route == "cart" && cartBadge > 0 -> {
                                    Badge(
                                        modifier = Modifier.clearAndSetSemantics { },
                                        containerColor = brandColors.bronze,
                                        contentColor = brandColors.onBronze,
                                    ) { Text(cartBadge.toPersian()) }
                                }
                                tab.route == "account" && unreadNotifs > 0 -> {
                                    Badge(containerColor = MaterialTheme.colorScheme.error)
                                }
                            }
                        }
                    ) {
                        Icon(
                            imageVector = if (selected) tab.selectedIcon else tab.unselectedIcon,
                            contentDescription = null,
                        )
                    }
                },
                label = {
                    Text(
                        text = tab.labelFa,
                        style = MaterialTheme.typography.labelSmall,
                        fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
                        maxLines = 1,
                    )
                },
                colors = NavigationBarItemDefaults.colors(
                    selectedIconColor = MaterialTheme.colorScheme.primary,
                    selectedTextColor = MaterialTheme.colorScheme.primary,
                    indicatorColor = MaterialTheme.colorScheme.primaryContainer,
                ),
            )
        }
    }
}
