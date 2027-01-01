package com.agon.app.data.remote

import com.agon.app.BuildConfig
import java.util.concurrent.TimeUnit
import kotlinx.serialization.json.Json
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okio.BufferedSink
import okhttp3.logging.HttpLoggingInterceptor
import retrofit2.Retrofit
import retrofit2.converter.kotlinx.serialization.asConverterFactory

// OkHttp can perform HTTP follow-ups (e.g. 503 with Retry-After: 0) even
// when connection retries are disabled. The rotating request cannot be replayed.
internal fun oneShotNativeRefresh(request: Request, endpoint: HttpUrl): Request {
    val body = request.body ?: return request
    if (request.method != "POST" || request.url != endpoint || body.isOneShot()) return request
    return request.newBuilder().method(request.method, object : RequestBody() {
        override fun contentType() = body.contentType()
        override fun contentLength() = body.contentLength()
        override fun isOneShot() = true
        override fun writeTo(sink: BufferedSink) = body.writeTo(sink)
    }).build()
}

object NetworkModule {
    val json = Json {
        ignoreUnknownKeys = true
        explicitNulls = false
        coerceInputValues = true
    }

    private val client: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .connectTimeout(20, TimeUnit.SECONDS)
            .readTimeout(35, TimeUnit.SECONDS)
            .writeTimeout(35, TimeUnit.SECONDS)
            .callTimeout(50, TimeUnit.SECONDS)
            .retryOnConnectionFailure(true)
            .apply {
                if (BuildConfig.DEBUG) {
                    addInterceptor(
                        HttpLoggingInterceptor().apply {
                            level = HttpLoggingInterceptor.Level.BASIC
                        },
                    )
                }
            }
            .build()
    }

    private val retrofit: Retrofit by lazy {
        Retrofit.Builder()
            .baseUrl(BuildConfig.API_BASE_URL)
            .client(client)
            .addConverterFactory(json.asConverterFactory("application/json".toMediaType()))
            .build()
    }

    val catalogApi: CatalogApi by lazy { retrofit.create(CatalogApi::class.java) }
    val blogApi: BlogApi by lazy { retrofit.create(BlogApi::class.java) }
    internal val highlights by lazy { retrofit.create(HighlightsApi::class.java) }
    private val privateRetrofit: Retrofit by lazy {
        val refresh = checkNotNull(BuildConfig.API_BASE_URL.toHttpUrl().resolve("auth/native/refresh"))
        Retrofit.Builder()
            .baseUrl(BuildConfig.API_BASE_URL)
            .client(OkHttpClient.Builder()
                .callTimeout(30, TimeUnit.SECONDS)
                .followRedirects(false)
                .followSslRedirects(false)
                .retryOnConnectionFailure(false)
                .addInterceptor { chain -> chain.proceed(oneShotNativeRefresh(chain.request(), refresh)) }
                .build())
            .addConverterFactory(json.asConverterFactory("application/json".toMediaType()))
            .build()
    }

    internal val support by lazy { privateRetrofit.create(SupportApi::class.java) }
    internal val planning by lazy { privateRetrofit.create(PlanningApi::class.java) }
    internal val features by lazy { privateRetrofit.create(CustomerFeaturesApi::class.java) }
    val nativeAuthApi: NativeAuthApi by lazy { privateRetrofit.create(NativeAuthApi::class.java) }
    val doorApi: NativeDoorApi by lazy { privateRetrofit.create(NativeDoorApi::class.java) }
    val estimateApi: CommerceEstimateApi by lazy { privateRetrofit.create(CommerceEstimateApi::class.java) }
    val nativeCheckoutApi: NativeCheckoutApi by lazy { privateRetrofit.create(NativeCheckoutApi::class.java) }
    val customerPurchaseApi: CustomerPurchaseApi by lazy { privateRetrofit.create(CustomerPurchaseApi::class.java) }
}
