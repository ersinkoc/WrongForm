# ADR 0309 — Dolduran oturumunun kayıt kapsamı

Durum: Kabul edildi

## Bağlam

Dolduran aynı form sürümüne dönmeli, kilitli başlangıç değerleri bağlantı yönetimindeki sonraki değişikliklerden etkilenmemelidir. Oturum kimliği tek başına erişim kanıtı değildir.

## Karar

Oturum `rs_` kimliğini, erişim ve varsa devam token'ının SHA-256 özetini, başlangıç değerlerini, kilitli anahtarları ve sona erme zamanını saklar. Token'ın rastgele bölümü veritabanına yazılmaz. Bağlantı ve versiyon yabancı anahtarları tenant ve formu birlikte doğrular. Taslak yalnız aynı tenant'ın oturumuna bağlanır.

Oturum süre sınırı ve motorun zaman çapası ayrı alanlardır. Okuma ve yazma tenant kapsamındadır. Oturum açan uygulama rolü yalnız kullanım ve doğrulama durumunu güncelleyebilir. Temizlik işi kendi görevine ayrılır.

## Sonuçlar

Yayın değişse bile oturum özgün sürümü kullanır. Dolduranın kayıtları yönetim oturumlarından ayrıdır ve tenant RLS ile korunur.
