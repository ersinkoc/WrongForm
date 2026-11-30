# 0095 — Tenant genel ayarları ve kullanımı

Durum: Kabul edildi

## Bağlam

Tenant sahipleri genel ayarları düzenler. Tenant ve platform yöneticileri aynı tenant kaydını kullandığından güncellemelerin ortak revizyonla korunması gerekir. Üye kotası davet rezervasyonlarını içerir.

## Karar

Genel ayarlar ad, dil, saat dilimi ve iki marka rengi ile sınırlıdır. Sunucu ortak BCP 47 şemasını çekirdeğin public API'sinden alır. PATCH yalnız verilen alanları değiştirir ve JSON içindeki diğer ayarları korur. Tenant güncellemesi mevcut satır kilidini ve revizyonu kullanır. Gerçek değişiklik mevcut `tenant.updated` olayıyla kaydedilir.

Plan kullanımı, rezervasyonları içeren üye kota sayacını yeniden kullanır. Plan sınırı ve ölçüm aynı sorgu anından gelir. Ölçüm kaynağı henüz olmayan alanlar `null` kullanır. Plan sınırlarında `null` sınırsızlığı temsil eder.

## Sonuçlar

Kullanım ekranı, davet sırasında uygulanan koltuk hesabını gösterir. Genel ayarlar sonraki fazların sakladığı yapılandırmaya ve platform planına müdahale etmez.
