# ADR 0390 — Form editöründe e-posta bildirimleri

Durum: Kabul edildi

## Bağlam

Form sahibi alındı ve ekip e-postalarını editörde ayarlayabilmelidir. Editörün üye veya rol dizinini okuma yetkisi ayrıca değerlendirilir.

## Karar

Bildirim penceresi tek bir taslak işlemiyle `settings.notifications` alanını düzenler. Eşzamanlı bildirim değişikliğinde son ayar yeniden yüklenir. Alındı adresi, saklanan dolduran adresi veya tekrarlı grubun dışında kalan bir e-posta alanıdır. PDF eki tercihi varsa korunur.

Ekip alıcılarına açık adres eklenebilir. Dizin, üye ve rol seçeneklerini mevcut yönetim yetkileri üzerinden sunar. Önceden seçilen ancak dizinde okunamayan alıcılar listede korunur ve çıkarılabilir. Açık adresler büyük veya küçük harf ayrımı olmadan tekilleştirilir.

## Sonuçlar

Form taslağı yeniden yayımlandığında bildirimler yeni ayarlarla çalışır. Mevcut alıcı ve yanıt paylaşımı kuralları teslim sırasında uygulanır.
