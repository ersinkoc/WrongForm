# 0121 — Eklenti log bağlamı ve maskeleme

Durum: Kabul edildi

## Bağlam

Eklenti olayları, işleri ve HTTP rotaları aynı sunucu log cephesini kullanır. Paralel çağrılar farklı tenant ve korelasyon kimlikleri taşıyabilir.

## Karar

Kernel, etkin istek bağlamını her çağrıda okur. Eklenti, tenant ve istek kimliklerini kendisi yazar. Yapılandırılmış alanları, açıkça hassas işaretlenen nesneleri ve tanınan kişisel veri biçimlerini yazımdan önce maskeler. Taşıyıcı, sunucu bileşiminin verdiği `PluginLogger` arayüzünü uygular. Yazıcı verilmemişse kayıtlar atılır.

## Sonuçlar

Bağlam ve maskeleme aynı kurallarla her yazıcıya uygulanır. JSON taşıyıcısının üretim bağlantısı ADR 0078 ve P1-T16i kapsamındadır.
