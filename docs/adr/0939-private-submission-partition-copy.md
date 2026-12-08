# ADR 0939 — Yanıtların özel aylık kopyası

Durum: Kabul edildi

## Bağlam

Yanıt tablosu çevrimiçi bölümlenecektir. İçerik, erişim özetleri ve şifreli zarflar, canlı yazımlar sürerken aynı veritabanındaki korumalı kopyaya aktarılır.

## Karar

Kopyanın birincil anahtarı `(id, created_at)` olur. Geçmiş ve yaklaşan UTC ayları ile geçici varsayılan bölüm hazırlanır. Mevcut arama indeksleri ve yanıtın dış başvuruları kopyada korunur. Kaynak tablodaki ekleme, güncelleme ve kaldırma aynı işlemde kopyaya yansır. Kopyanın hiçbir bölümüne uygulama rolü doğrudan erişmez.

## Sonuçlar

İçerik veya özetler bakım komutunun çıktısına girmez. Yanıt değişikliği ve gizlilik tetikleyicileri etkin tabloda çalışır. Geçmiş kopyalama, gelen başvuruların taşınması ve etkinleştirme ayrı işlemlerdir.
