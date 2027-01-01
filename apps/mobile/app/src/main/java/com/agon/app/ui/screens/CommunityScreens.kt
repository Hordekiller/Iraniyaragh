package com.agon.app.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material.icons.outlined.SupportAgent
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.AssignmentReturn
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.outlined.FavoriteBorder
import androidx.compose.material.icons.outlined.RateReview
import androidx.compose.material.icons.outlined.StarOutline
import androidx.compose.material.icons.outlined.Verified
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import com.agon.app.data.ArticleBlock
import com.agon.app.data.formatToman
import com.agon.app.data.toPersian
import com.agon.app.data.toPersianDigits
import com.agon.app.ui.components.CatalogImage
import com.agon.app.ui.components.EmptyStateCard
import com.agon.app.ui.components.ProductCard
import com.agon.app.ui.components.ProductCardLayout
import com.agon.app.ui.theme.IraniyaraghSpacing
import com.agon.app.ui.theme.IraniyaraghTheme
import com.agon.app.viewmodel.AppViewModel

@Composable
fun WishlistScreen(
    vm: AppViewModel,
    onBack: () -> Unit,
    onNavigateToProduct: (String) -> Unit,
    onNavigateToShop: () -> Unit,
) {
    val signedIn = vm.userProfile.isLoggedIn
    androidx.compose.runtime.LaunchedEffect(signedIn) { if (signedIn) vm.hub.refreshWishlist() }
    val wishlistProducts = vm.allProducts.filter { it.id in vm.wishlistIds }

    Scaffold(
        topBar = {
            Surface(color = MaterialTheme.colorScheme.surface, tonalElevation = 1.dp) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 8.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "بازگشت")
                    }
                    Text("علاقه‌مندی‌ها", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                }
            }
        }
    ) { innerPadding ->
        LazyColumn(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
                .background(MaterialTheme.colorScheme.background),
            contentPadding = PaddingValues(IraniyaraghSpacing.lg),
            verticalArrangement = Arrangement.spacedBy(IraniyaraghSpacing.md),
        ) {
            if (signedIn && vm.hub.savingWish) item { androidx.compose.material3.LinearProgressIndicator(Modifier.fillMaxWidth()) }
            if (signedIn && vm.hub.wishFailed) item {
                TextButton(onClick = { vm.hub.refreshWishlist() }) { Text("دریافت ناموفق بود؛ تلاش دوباره") }
            }
            if (vm.wishlistIds.size > wishlistProducts.size) item {
                Text("بخشی از فهرست هنوز در کاتالوگ دریافت نشده است.")
            }
            if (vm.wishlistIds.isEmpty() && (!signedIn || vm.hub.bookmarks != null && !vm.hub.wishFailed)) {
                item {
                    EmptyStateCard(
                        icon = Icons.Outlined.FavoriteBorder,
                        title = "لیست علاقه‌مندی‌ها خالی است",
                        description = "کالاهای موردنیاز پروژه خود را با لمس قلب ذخیره کنید تا دسترسی سریعی به آن‌ها داشته باشید.",
                        actionLabel = "مشاهده فروشگاه",
                        onAction = onNavigateToShop,
                    )
                }
            } else {
                items(wishlistProducts, key = { it.id }) { p ->
                    ProductCard(
                        product = p,
                        layout = ProductCardLayout.LIST,
                        isWishlisted = true,
                        onClick = { onNavigateToProduct(p.id) },
                        onToggleWishlist = { vm.toggleWishlist(p.id) },
                        onQuickAdd = { onNavigateToProduct(p.id) },
                    )
                }
            }
        }
    }
}

@Composable
fun ReturnsScreen(vm: AppViewModel, onBack: () -> Unit, onChat: () -> Unit) {
    val handler = androidx.compose.ui.platform.LocalUriHandler.current
    CustomerPanel("پیگیری مرجوعی", onBack) {
        item {
            Text("اگر قطعه داخل بسته معیوب است یا کالای تحویلی با فاکتور مغایرت دارد، شماره سفارش و مشخصات کالا را برای پشتیبانی آماده کنید.")
        }
        item { Text("قبل از ارسال کالا، روش بازگشت را با فروشگاه هماهنگ کنید. گارانتی هر کالا را در صفحه همان محصول ببینید.") }
        item {
            Button(onClick = onChat) { Text("گفت‌وگو با پشتیبانی") }
            TextButton(onClick = { runCatching { handler.openUri("https://iraniyaragh.com/contact") }
                .onFailure { vm.showMessage("مرورگر در دسترس نیست") } }) { Text("راه‌های تماس در سایت") }
        }
    }
}

@Composable
fun ArticlesScreen(
    onChat: () -> Unit,
    vm: AppViewModel,
    onBack: () -> Unit,
    onOpenArticle: (String) -> Unit,
) {
    Scaffold(
        topBar = {
            Surface(color = MaterialTheme.colorScheme.surface, tonalElevation = 1.dp) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 8.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "بازگشت")
                    }
                    Text("مجلهٔ آموزشی", Modifier.weight(1f), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                    IconButton(onClick = onChat) { Icon(Icons.Outlined.SupportAgent, "گفت‌وگو با پشتیبانی") }
                }
            }
        }
    ) { innerPadding ->
        LazyColumn(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
                .background(MaterialTheme.colorScheme.background),
            contentPadding = PaddingValues(IraniyaraghSpacing.lg),
            verticalArrangement = Arrangement.spacedBy(IraniyaraghSpacing.md),
        ) {
            item {
                Surface(onClick = onChat, shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.primaryContainer) {
                    Row(Modifier.fillMaxWidth().padding(16.dp), verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Icon(Icons.Outlined.SupportAgent, null, Modifier.size(36.dp))
                        Column {
                            Text("در انتخاب یا نصب یراق سؤال دارید؟", style = MaterialTheme.typography.titleMedium)
                            Text("از پشتیبانی بپرسید", style = MaterialTheme.typography.bodyMedium)
                        }
                    }
                }
            }
            if (vm.articlesLoading && vm.articles.isEmpty()) item { LinearProgressIndicator(Modifier.fillMaxWidth()) }
            if (!vm.articlesLoading && vm.articlesErrorFa == null && vm.articles.isEmpty()) item {
                Text("هنوز آموزشی منتشر نشده است.")
                TextButton({ vm.loadArticles(reset = true) }) { Text("به‌روزرسانی") }
            }
            vm.articlesErrorFa?.let { error ->
                item { Text(error); TextButton(onClick = { vm.loadArticles(reset = vm.articles.isEmpty()) }) { Text("تلاش دوباره") } }
            }
            items(vm.articles, key = { it.id }) { art ->
                Surface(
                    onClick = { onOpenArticle(art.id) },
                    shape = MaterialTheme.shapes.medium,
                    color = MaterialTheme.colorScheme.surface,
                    border = BorderStroke(1.dp, IraniyaraghTheme.brandColors.cardBorder),
                ) {
                    Column {
                        CatalogImage(
                            url = art.coverUrl,
                            contentDescription = art.coverAlt ?: art.titleFa,
                            contentScale = ContentScale.Crop,
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(160.dp),
                        )
                        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                Text(art.categoryFa, Modifier.weight(1f), style = MaterialTheme.typography.labelSmall, color = IraniyaraghTheme.brandColors.bronze)
                                Text("${art.dateFa.toPersianDigits()} • ${art.readMinutes.toPersian()} دقیقه", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                            Text(art.titleFa, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                            Text(art.summaryFa, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                }
            }
            if (vm.articlesHaveMore) item {
                TextButton(onClick = { vm.loadArticles() }, enabled = !vm.articlesLoading) { Text("مقالات بیشتر") }
            }
        }
    }
}

@Composable
fun ArticleDetailScreen(
    onChat: () -> Unit,
    articleId: String,
    vm: AppViewModel,
    onBack: () -> Unit,
    onNavigateToProduct: (String) -> Unit,
) {
    LaunchedEffect(articleId) { vm.loadArticle(articleId) }
    val scroll = rememberLazyListState()
    val article = vm.articleDetails
    val related = article?.relatedProductIds.orEmpty().mapNotNull { pid -> vm.allProducts.find { it.id == pid } }

    Scaffold(
        topBar = {
            Surface(color = MaterialTheme.colorScheme.surface, tonalElevation = 1.dp) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 8.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "بازگشت")
                    }
                    Text(article?.categoryFa ?: "مجله ایرانی یراق", Modifier.weight(1f), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                    IconButton(onClick = onChat) { Icon(Icons.Outlined.SupportAgent, "پرسش دربارهٔ آموزش") }
                }
            }
        },
        bottomBar = {
            if (article != null) Surface(shadowElevation = 4.dp) {
                Column {
                    LinearProgressIndicator(progress = {
                        val info = scroll.layoutInfo
                        if (info.totalItemsCount == 0) 0f else if (!scroll.canScrollForward) 1f
                        else (info.visibleItemsInfo.lastOrNull()?.index ?: 0).toFloat() / info.totalItemsCount
                    }, modifier = Modifier.fillMaxWidth())
                    TextButton(onClick = onChat, modifier = Modifier.fillMaxWidth()) {
                        Icon(Icons.Outlined.SupportAgent, null)
                        Text("پرسش دربارهٔ این آموزش", Modifier.padding(horizontal = 8.dp))
                    }
                }
            }
        }
    ) { innerPadding ->
        LazyColumn(
            state = scroll,
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
                .background(MaterialTheme.colorScheme.background),
            contentPadding = PaddingValues(IraniyaraghSpacing.lg),
            verticalArrangement = Arrangement.spacedBy(IraniyaraghSpacing.md),
        ) {
            if (article == null) {
                item {
                    Text(vm.articleDetailErrorFa ?: "در حال دریافت مقاله…")
                    if (vm.articleDetailErrorFa != null) TextButton(onClick = { vm.loadArticle(articleId) }) { Text("تلاش دوباره") }
                }
                return@LazyColumn
            }
            if (article.coverUrl != null) item {
                CatalogImage(
                    url = article.coverUrl,
                    contentDescription = article.coverAlt ?: article.titleFa,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(210.dp)
                        .clip(MaterialTheme.shapes.medium),
                )
            }
            item {
                Text(article.titleFa, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(4.dp))
                Text("${article.dateFa.toPersianDigits()} • زمان مطالعه ${article.readMinutes.toPersian()} دقیقه", style = MaterialTheme.typography.labelMedium, color = IraniyaraghTheme.brandColors.bronze)
            }
            items(article.blocks) { block ->
                when (block) {
                    is ArticleBlock.Text -> if (block.heading) {
                        Text(block.value, Modifier.padding(top = 8.dp).semantics { heading() },
                            color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.titleLarge)
                    } else Text(block.value, style = MaterialTheme.typography.bodyLarge)
                    is ArticleBlock.Image -> CatalogImage(block.url, contentDescription = "تصویر مقاله",
                        modifier = Modifier.fillMaxWidth().height(220.dp).clip(MaterialTheme.shapes.medium), contentScale = ContentScale.Fit)
                }
            }
            if (related.isNotEmpty()) {
                item {
                    HorizontalDivider()
                    Spacer(Modifier.height(6.dp))
                    Text("یراق‌آلات مرتبط با این آموزش", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                }
                items(related, key = { it.id }) { p ->
                    ProductCard(
                        product = p,
                        layout = ProductCardLayout.LIST,
                        isWishlisted = p.id in vm.wishlistIds,
                        onClick = { onNavigateToProduct(p.id) },
                        onToggleWishlist = { vm.toggleWishlist(p.id) },
                        onQuickAdd = { onNavigateToProduct(p.id) },
                    )
                }
            }
        }
    }
}
