# ADR 0519 — Tasarlanmış PDF'nin yanıt belgesi işi

Durum: Kabul edildi

## Bağlam

Yanıtın PDF işi yetkili şablonun yayımlanan sürümünü kullanmalı; kuyruk beklerken güncellenen şablon aynı işin girdisini değiştirmemelidir.

## Karar

API ve işçi şablonu tenant, form ve sürümle çözer. Tasarlanmış yerleşim etkin kurulum kaydından yüklenir. İzinli alanların değerleri özgün yayının alan şemasıyla yeniden ayrıştırılır. Görseller özgün form yayını, yanıt ve atanmış tema kayıtlarına göre çözülür. Yerleşim özel Chromium taşımasını kullanır. Şablon doğrulama QR'ı istiyorsa PDF'nin adresi yayımda ayrılan kodla eşleşir.

## Sonuçlar

Otomatik ve tasarlanmış PDF aynı kuyruk, özel depolama ve doğrulama akışını paylaşır. Şablon tasarımcısı ayrı sürümleme uçları kullanabilir.
