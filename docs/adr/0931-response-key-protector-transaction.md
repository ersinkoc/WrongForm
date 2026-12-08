# ADR 0931 — Yanıt anahtarı koruyucusunun işlem kapsamı

Durum: Kabul edildi

## Bağlam

Yerel yanıt anahtarı şifreleme işlemi eşzamanlıdır. Sağlayıcıya bağlanan anahtar koruması eşzamansız olabilir ve kuruluş ayarlarını yanıt anahtarının bulunduğu transaction içinde okumalıdır.

## Karar

Anahtar deposu koruyucuya açık kuruluş ve anahtar sürümü kapsamı ile mevcut SQL işlemini verir. Koruyucu sarma ve açmayı eşzamanlı veya eşzamansız tamamlayabilir. Mevcut yerel `ResponseKeyRing` aynı saklama biçimi ve `master:vN` referansıyla çalışır. Anahtar açılamazsa işlem yanıt değerlerini açmadan hata verir. Açık anahtarın geçici kopyası hata durumunda temizlenir.

## Sonuçlar

Mevcut yanıtların veritabanı kaydı değişmez. Sağlayıcı katmanı başka bağlantı açmadan kuruluşu doğrulayabilir. Uzak hizmet seçimi ve yeni anahtar kaynağının etkinleştirilmesi ayrı kararlardır.
