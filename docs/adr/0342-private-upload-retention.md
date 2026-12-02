# ADR 0342 — Geçici yükleme nesneleri ve sahipsiz dosyalar için temizlik

Durum: Kabul edildi

## Bağlam

Özel `upl_` nesnesi yükleme devamı için özgün baytları barındırır. Tamamlanan görselin kalıcı `fil_` kopyası, metaverisi temizlenmiş doğrulanmış çıktıdır.

## Karar

Doğrulanmış `fil_` nesnesi ve dosya durumu kalıcılaştıktan sonra aynı aktarıma ait özgün `upl_` kopyası kaldırılır. Onaylı SHA-256, terminal ofset ve kalıcı nesnenin başlık boyutu doğrulanır. Geçici nesne kaldırıldıktan sonra `staged_deleted_at` kaydedilir. Her 15 dakikada bir çekirdek iş, geriye kalan uygun aktarımları yeniden dener. Kalıcı `fil_` kopyası ve dosya referansı korunur.

Süresi dolan veya iptal edilen diğer aktarımlar için ayrı zamanlanmış temizlik varsayılan kapalı olur. Etkinleştirilirse yalnız yükleme ve ilk dolduran oturumu en az 24 saat önce sona ermiş ve bir submission'a veya başka bir kalıcı kaynağa bağlanmamış dosyalar temizlenebilir. Bu durumda özel nesneler ve ilgili yükleme/dosya kayıtları kaldırılabilir.

Her iki işlem için de insan onayı 3 Aralık 2026 tarihinde alındı. Sahipsiz dosya işi ayrı ve varsayılan kapalıdır.

## Sonuçlar

Yarım kalan yüklemeler etkin süre içinde sürdürülebilir. Zamanlanmış temizlik kalıcı sahipliği olan dosyaları kapsamaz.
