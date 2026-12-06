# ADR 0500 — Belge doğrulamasında açık üstveri ve özet

Durum: Kabul edildi

## Bağlam

Doğrulayıcıya belgenin kaydını ve geçerliliğini göstermek gerekir. Yanıt değerleri ve özel PDF kuruluştaki yetki kapsamında kalır.

## Karar

Kurulum alanındaki doğrulama uçları ortak IP kotasına tabidir. Platform sorgusu eşsiz koddan yalnız kuruluş kimliğini bulur. Sonraki sorgu kuruluş işleminde, aynı kod ve açık kuruluş filtresiyle belge durumunu ve izin verilen üstveriyi okur. Etkin olmayan kuruluşlar ve silinmiş veya arındırılmış yanıtlar görünmez.

Dosya karşılaştırma ucu yalnız küçük harfli SHA-256 özetini kabul eder. Özet eşleşmesi ve iptal durumu bağımsızdır. Yanıtlar önbelleğe alınmaz.

## Sonuçlar

Doğrulama sayfası aynı uçlarla oturumsuz çalışabilir. Belge dosyasının erişim kuralları ve imzalı adresleri mevcut belge servisinde kalır.
