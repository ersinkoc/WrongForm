# 0041 — Eklenti konfigürasyon görünümleri

Durum: Kabul edildi

## Bağlam

Dağıtımın JSON Schema'sı yönetim formunu besler. Vld şemasının varsayılanları ve kuralları sunucuda çalışmalıdır. Platform yapılandırması eşzamanlı okunur.

## Karar

Sunucu bundle'ı vld şemasını `configSchema` olarak export eder. Kernel kurulumdan gelen platform girdisini açılışta doğrular. `both` kapsamı tenant girdisini platform girdisine üst düzeyde birleştirir. Tenant yazımı birleşik girdiyi doğrular ve tenant'ın ham girdisini saklar. Okuma önbelleğinin süresi 30 saniyedir.

## Sonuçlar

Varsayılanlar ve doğrulama sunucu şemasından gelir. Yerel yazım eski önbelleği temizler. Süreçler diğer süreçlerden yapılan yazımları önbellek süresi sonunda görür.
