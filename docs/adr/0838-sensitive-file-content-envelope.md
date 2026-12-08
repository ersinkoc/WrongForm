# ADR 0838 — Hassas dosyalar için akışlı içerik zarfı

Durum: Kabul edildi

## Bağlam

Hassas form alanı eklerinin içerikleri, özel depolamada da veritabanındaki yanıt değeri kadar korunmalıdır. Büyük dosyalarda tüm içeriği belleğe almak gerekmez.

## Karar

Sürüm baytı ve 16 baytlık rastgele tuzla yeni dosya anahtarını kuruluş DEK'inden HKDF-SHA-256 ile türet. Dosyayı 64 KiB parçalarına böl. Her parçayı benzersiz sıra numarası nonce'u ile AES-256-GCM kullanarak mühürle. AAD kuruluşu, dosyayı, DEK sürümünü, özgün bayt boyutunu ve parça sırasını bağlar. Boş dosya için bir doğrulanabilir parça yaz.

## Sonuçlar

Her parça açık baytlar tüketiciye sunulmadan önce doğrulanır. Eksik, taşan ve yanlış kapsamdaki akış reddedilir. Dosya boyutu bilindiği için şifreli depolama boyutu önceden hesaplanabilir.
