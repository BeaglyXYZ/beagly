# Keluaran `data:signal`, 12 Des 2026

Disalin persis dari `pnpm --filter @beagly/backend data:signal` (R7v1 lalu R6v1) atas data fase 1.
Penjelasan dan keterbatasan: `docs/research/signal-check.md`.

## R7v1: n = 1013, RUG 661 (65.3%), RUN 352

| venue | n | RUG | RUG % |
| --- | --- | --- | --- |
| meteora-damm-v2 | 198 | 107 | 54.0% |
| meteora-dbc | 66 | 49 | 74.2% |
| pumpswap | 509 | 355 | 69.7% |
| raydium | 207 | 131 | 63.3% |
| raydium-launchlab | 33 | 19 | 57.6% |

| launch month | n | RUG % |
| --- | --- | --- |
| 2026-06 | 33 | 66.7% |
| 2026-07 | 44 | 52.3% |
| 2026-08 | 65 | 58.5% |
| 2026-09 | 359 | 61.3% |
| 2026-10 | 370 | 69.7% |
| 2026-11 | 142 | 70.4% |

### Per feature (single-feature AUC; quintile buckets, RUG rate low → high)

| feature | n | AUC | Q1 | Q2 | Q3 | Q4 | Q5 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| last6h_volume_share | 1013 | 0.387 | 88.1% (0.000–0.001) | 64.5% (0.001–0.008) | 55.0% (0.008–0.028) | 56.2% (0.028–0.085) | 62.6% (0.085–0.995) |
| drawdown_from_high_pct | 1013 | 0.398 | 81.7% (-100.000–-97.100) | 71.9% (-97.100–-92.920) | 55.9% (-92.870–-80.640) | 57.1% (-80.370–-54.970) | 59.6% (-54.880–0.000) |
| sell_share | 1013 | 0.585 | 60.4% (0.015–0.424) | 58.6% (0.424–0.469) | 60.4% (0.469–0.509) | 67.0% (0.509–0.590) | 79.8% (0.590–0.997) |
| log_median_trade_usd | 1013 | 0.418 | 80.7% (0.000–0.790) | 65.0% (0.792–1.063) | 61.9% (1.063–1.232) | 57.1% (1.233–1.398) | 61.6% (1.398–2.984) |
| active_hours | 1013 | 0.420 | 78.2% (12.000–20.000) | 68.5% (20.000–24.000) | 54.0% (24.000–25.000) | 61.1% (25.000–25.000) | 64.5% (25.000–25.000) |
| trades_per_wallet | 1013 | 0.428 | 79.7% (1.003–1.853) | 63.5% (1.853–2.208) | 61.9% (2.210–2.575) | 61.1% (2.579–3.093) | 60.1% (3.093–600.000) |
| price_change_pct | 1013 | 0.429 | 84.7% (-100.000–-93.050) | 67.0% (-93.040–-79.220) | 42.6% (-79.170–-11.420) | 67.5% (-11.020–114.260) | 64.5% (116.220–2759442.270) |
| first6h_volume_share | 1013 | 0.569 | 66.3% (0.000–0.624) | 62.6% (0.625–0.815) | 49.5% (0.815–0.929) | 62.6% (0.929–0.990) | 85.2% (0.990–1.000) |
| sell_volume_share | 1013 | 0.567 | 65.8% (0.019–0.486) | 55.7% (0.487–0.517) | 60.4% (0.517–0.544) | 65.5% (0.544–0.598) | 78.8% (0.598–0.995) |
| volatility_hourly | 1013 | 0.555 | 64.4% (0.001–0.138) | 61.1% (0.139–0.237) | 59.9% (0.237–0.329) | 60.1% (0.329–0.473) | 80.8% (0.473–4.306) |
| log_runup_max_pct | 1013 | 0.555 | 58.9% (0.000–1.703) | 61.1% (1.704–2.190) | 69.3% (2.191–2.605) | 66.0% (2.608–3.022) | 70.9% (3.023–6.442) |
| hours_since_last_trade | 1013 | 0.551 | 57.9% (0.000–0.000) | 62.1% (0.000–0.000) | 62.9% (0.000–0.000) | 67.0% (0.000–0.000) | 76.4% (0.000–12.490) |
| log_unique_wallets_sampled | 1013 | 0.453 | 68.8% (0.477–2.204) | 71.4% (2.204–2.328) | 65.8% (2.328–2.483) | 58.6% (2.484–2.670) | 61.6% (2.670–3.037) |
| top_hour_volume_share | 1013 | 0.541 | 66.8% (0.044–0.314) | 58.1% (0.314–0.448) | 64.4% (0.448–0.592) | 63.5% (0.592–0.776) | 73.4% (0.777–1.000) |
| top5_wallet_volume_share | 1013 | 0.538 | 66.3% (0.053–0.183) | 57.6% (0.184–0.224) | 66.3% (0.225–0.275) | 59.6% (0.275–0.372) | 76.4% (0.374–1.000) |
| log_volume_usd | 1013 | 0.522 | 62.9% (4.009–4.763) | 66.0% (4.764–5.190) | 66.8% (5.193–5.594) | 62.6% (5.595–6.042) | 68.0% (6.043–8.175) |
| trades_all_sampled | 1013 | 0.481 | 61.9% (0.000–0.000) | 65.5% (0.000–0.000) | 68.3% (0.000–0.000) | 65.5% (0.000–0.000) | 65.0% (0.000–1.000) |
| lp_removes_24h | 707 | 0.490 | 58.9% (0.000–0.000) | 66.7% (0.000–0.000) | 65.5% (0.000–0.000) | 73.0% (0.000–0.000) | 62.7% (0.000–86.000) |

### Models (5-fold stratified CV × 5 repeats)

| model | features | CV AUC (min–max) | accuracy | majority-class accuracy |
| --- | --- | --- | --- | --- |
| logistic L2 | venue only | 0.557 (0.549–0.563) | 65.3% | 65.3% |
| logistic L2 | OHLCV features | 0.618 (0.610–0.625) | 65.5% | 65.3% |
| logistic L2 | all features, no venue | 0.642 (0.631–0.650) | 63.8% | 65.3% |
| logistic L2 | all features + venue | 0.651 (0.642–0.662) | 65.5% | 65.3% |
| tree depth 3 | venue only | 0.554 (0.547–0.561) | 65.3% | 65.3% |
| tree depth 3 | OHLCV features | 0.645 (0.639–0.656) | 65.2% | 65.3% |
| tree depth 3 | all features, no venue | 0.636 (0.621–0.647) | 65.2% | 65.3% |
| tree depth 3 | all features + venue | 0.634 (0.621–0.650) | 65.2% | 65.3% |

### Time split (train launch weeks < 2026-09-28: n=392; test ≥ 2026-09-28: n=621)

| model | features | test AUC | test RUG % |
| --- | --- | --- | --- |
| logistic | OHLCV features | 0.623 | 67.6% |
| logistic | all features, no venue | 0.647 | 67.6% |
| logistic | all features + venue | 0.645 | 67.6% |
| tree | OHLCV features | 0.627 | 67.6% |
| tree | all features, no venue | 0.633 | 67.6% |
| tree | all features + venue | 0.633 | 67.6% |

### Logistic coefficients (standardised; + = more RUG), fit on all rows

| feature | coef |
| --- | --- |
| log_unique_wallets_sampled | -0.418 |
| log_median_trade_usd | -0.315 |
| hours_since_last_trade | 0.295 |
| first6h_volume_share | -0.283 |
| active_hours | -0.239 |
| log_volume_usd | 0.225 |
| venue_meteora-damm-v2 | -0.184 |
| log_runup_max_pct | 0.181 |
| volatility_hourly | 0.162 |
| trades_all_sampled | -0.149 |
| sell_volume_share | 0.144 |
| sell_share | 0.098 |
| trades_per_wallet | -0.095 |
| venue_pumpswap | 0.080 |
| price_change_pct | 0.079 |
| last6h_volume_share | 0.071 |
| lp_removes_24h | 0.068 |
| venue_meteora-dbc | 0.066 |
| venue_raydium | 0.052 |
| top_hour_volume_share | 0.041 |
| venue_raydium-launchlab | -0.025 |
| top5_wallet_volume_share | -0.023 |
| drawdown_from_high_pct | -0.021 |

### Depth-3 tree, fit on all rows

```
price_change_pct ≤ -92.000 (n=1013)
  sell_volume_share ≤ 0.628 (n=241)
    top5_wallet_volume_share ≤ 0.211 (n=145)
      → RUG 59% (n=29)
    top5_wallet_volume_share > 0.211
      → RUG 80% (n=116)
  sell_volume_share > 0.628
    log_median_trade_usd ≤ 0.980 (n=96)
      → RUG 99% (n=68)
    log_median_trade_usd > 0.980
      → RUG 89% (n=28)
price_change_pct > -92.000
  log_runup_max_pct ≤ 2.342 (n=772)
    drawdown_from_high_pct ≤ -94.740 (n=312)
      → RUG 81% (n=31)
    drawdown_from_high_pct > -94.740
      → RUG 47% (n=281)
  log_runup_max_pct > 2.342
    volatility_hourly ≤ 0.586 (n=460)
      → RUG 63% (n=416)
    volatility_hourly > 0.586
      → RUG 84% (n=44)
```

## R6v1: n = 1013, RUG 365 (36.0%), RUN 648

| venue | n | RUG | RUG % |
| --- | --- | --- | --- |
| meteora-damm-v2 | 198 | 39 | 19.7% |
| meteora-dbc | 66 | 23 | 34.8% |
| pumpswap | 509 | 227 | 44.6% |
| raydium | 207 | 65 | 31.4% |
| raydium-launchlab | 33 | 11 | 33.3% |

| launch month | n | RUG % |
| --- | --- | --- |
| 2026-06 | 33 | 45.5% |
| 2026-07 | 44 | 27.3% |
| 2026-08 | 65 | 32.3% |
| 2026-09 | 359 | 32.6% |
| 2026-10 | 370 | 37.0% |
| 2026-11 | 142 | 44.4% |

### Per feature (single-feature AUC; quintile buckets, RUG rate low → high)

| feature | n | AUC | Q1 | Q2 | Q3 | Q4 | Q5 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| last6h_volume_share | 1013 | 0.304 | 74.3% (0.000–0.001) | 39.9% (0.001–0.008) | 15.8% (0.008–0.028) | 18.7% (0.028–0.085) | 31.5% (0.085–0.995) |
| active_hours | 1013 | 0.322 | 66.3% (12.000–20.000) | 39.4% (20.000–24.000) | 24.8% (24.000–25.000) | 20.7% (25.000–25.000) | 29.1% (25.000–25.000) |
| price_change_pct | 1013 | 0.342 | 75.7% (-100.000–-93.050) | 32.0% (-93.040–-79.220) | 10.9% (-79.170–-11.420) | 29.6% (-11.020–114.260) | 32.0% (116.220–2759442.270) |
| first6h_volume_share | 1013 | 0.648 | 33.7% (0.000–0.624) | 23.2% (0.625–0.815) | 18.8% (0.815–0.929) | 35.0% (0.929–0.990) | 69.5% (0.990–1.000) |
| drawdown_from_high_pct | 1013 | 0.357 | 59.4% (-100.000–-97.100) | 47.8% (-97.100–-92.920) | 18.3% (-92.870–-80.640) | 23.6% (-80.370–-54.970) | 31.0% (-54.880–0.000) |
| trades_per_wallet | 1013 | 0.357 | 62.4% (1.003–1.853) | 37.4% (1.853–2.208) | 25.2% (2.210–2.575) | 25.1% (2.579–3.093) | 30.0% (3.093–600.000) |
| log_median_trade_usd | 1013 | 0.367 | 58.9% (0.000–0.790) | 39.9% (0.792–1.063) | 29.7% (1.063–1.232) | 22.2% (1.233–1.398) | 29.6% (1.398–2.984) |
| sell_volume_share | 1013 | 0.631 | 33.7% (0.019–0.486) | 20.2% (0.487–0.517) | 27.2% (0.517–0.544) | 37.9% (0.544–0.598) | 61.1% (0.598–0.995) |
| top_hour_volume_share | 1013 | 0.630 | 26.7% (0.044–0.314) | 27.1% (0.314–0.448) | 31.7% (0.448–0.592) | 37.4% (0.592–0.776) | 57.1% (0.777–1.000) |
| sell_share | 1013 | 0.626 | 33.7% (0.015–0.424) | 25.6% (0.424–0.469) | 21.8% (0.469–0.509) | 33.0% (0.509–0.590) | 66.0% (0.590–0.997) |
| top5_wallet_volume_share | 1013 | 0.604 | 26.2% (0.053–0.183) | 28.6% (0.184–0.224) | 37.1% (0.225–0.275) | 38.4% (0.275–0.372) | 49.8% (0.374–1.000) |
| log_unique_wallets_sampled | 1013 | 0.397 | 43.6% (0.477–2.204) | 44.8% (2.204–2.328) | 45.5% (2.328–2.483) | 21.7% (2.484–2.670) | 24.6% (2.670–3.037) |
| hours_since_last_trade | 1013 | 0.603 | 26.7% (0.000–0.000) | 31.0% (0.000–0.000) | 26.2% (0.000–0.000) | 35.0% (0.000–0.000) | 61.1% (0.000–12.490) |
| volatility_hourly | 1013 | 0.527 | 46.0% (0.001–0.138) | 26.6% (0.139–0.237) | 29.2% (0.237–0.329) | 24.1% (0.329–0.473) | 54.2% (0.473–4.306) |
| log_volume_usd | 1013 | 0.474 | 35.1% (4.009–4.763) | 42.9% (4.764–5.190) | 37.6% (5.193–5.594) | 31.5% (5.595–6.042) | 33.0% (6.043–8.175) |
| lp_removes_24h | 707 | 0.477 | 36.2% (0.000–0.000) | 36.9% (0.000–0.000) | 36.6% (0.000–0.000) | 45.4% (0.000–0.000) | 33.1% (0.000–86.000) |
| trades_all_sampled | 1013 | 0.478 | 33.7% (0.000–0.000) | 38.4% (0.000–0.000) | 33.7% (0.000–0.000) | 37.4% (0.000–0.000) | 36.9% (0.000–1.000) |
| log_runup_max_pct | 1013 | 0.500 | 38.1% (0.000–1.703) | 36.5% (1.704–2.190) | 34.2% (2.191–2.605) | 32.0% (2.608–3.022) | 39.4% (3.023–6.442) |

### Models (5-fold stratified CV × 5 repeats)

| model | features | CV AUC (min–max) | accuracy | majority-class accuracy |
| --- | --- | --- | --- | --- |
| logistic L2 | venue only | 0.595 (0.590–0.598) | 64.0% | 64.0% |
| logistic L2 | OHLCV features | 0.714 (0.711–0.719) | 71.8% | 64.0% |
| logistic L2 | all features, no venue | 0.747 (0.742–0.753) | 73.2% | 64.0% |
| logistic L2 | all features + venue | 0.764 (0.758–0.770) | 74.8% | 64.0% |
| tree depth 3 | venue only | 0.595 (0.592–0.599) | 64.0% | 64.0% |
| tree depth 3 | OHLCV features | 0.747 (0.737–0.760) | 75.2% | 64.0% |
| tree depth 3 | all features, no venue | 0.741 (0.733–0.749) | 74.5% | 64.0% |
| tree depth 3 | all features + venue | 0.741 (0.733–0.751) | 74.6% | 64.0% |

### Time split (train launch weeks < 2026-09-28: n=392; test ≥ 2026-09-28: n=621)

| model | features | test AUC | test RUG % |
| --- | --- | --- | --- |
| logistic | OHLCV features | 0.706 | 38.0% |
| logistic | all features, no venue | 0.713 | 38.0% |
| logistic | all features + venue | 0.725 | 38.0% |
| tree | OHLCV features | 0.770 | 38.0% |
| tree | all features, no venue | 0.770 | 38.0% |
| tree | all features + venue | 0.770 | 38.0% |

### Logistic coefficients (standardised; + = more RUG), fit on all rows

| feature | coef |
| --- | --- |
| active_hours | -0.600 |
| log_unique_wallets_sampled | -0.446 |
| first6h_volume_share | -0.444 |
| hours_since_last_trade | 0.373 |
| log_median_trade_usd | -0.366 |
| venue_meteora-damm-v2 | -0.341 |
| top_hour_volume_share | 0.323 |
| trades_all_sampled | -0.298 |
| venue_pumpswap | 0.266 |
| sell_volume_share | 0.244 |
| log_volume_usd | 0.186 |
| lp_removes_24h | 0.140 |
| drawdown_from_high_pct | 0.138 |
| trades_per_wallet | -0.135 |
| price_change_pct | 0.130 |
| log_runup_max_pct | 0.112 |
| venue_meteora-dbc | -0.105 |
| sell_share | 0.077 |
| venue_raydium | 0.067 |
| volatility_hourly | 0.042 |
| top5_wallet_volume_share | 0.016 |
| venue_raydium-launchlab | 0.008 |
| last6h_volume_share | -0.005 |

### Depth-3 tree, fit on all rows

```
price_change_pct ≤ -92.000 (n=1013)
  active_hours ≤ 22.000 (n=241)
    top_hour_volume_share ≤ 0.537 (n=154)
      → RUG 70% (n=30)
    top_hour_volume_share > 0.537
      → RUG 87% (n=124)
  active_hours > 22.000
    log_volume_usd ≤ 5.601 (n=87)
      → RUG 73% (n=44)
    log_volume_usd > 5.601
      → RUG 44% (n=43)
price_change_pct > -92.000
  active_hours ≤ 19.000 (n=772)
    trades_all_sampled ≤ 0.000 (n=91)
      → RUG 60% (n=62)
    trades_all_sampled > 0.000
      → RUG 24% (n=29)
  active_hours > 19.000
    sell_volume_share ≤ 0.448 (n=681)
      → RUG 49% (n=57)
    sell_volume_share > 0.448
      → RUG 18% (n=624)
```

