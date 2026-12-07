# ADR 0719 — Saklanan belge önerisini inceleme

Durum: Kabul edildi

## Bağlam

Bir yanıt birden fazla belge ve çıkarım planı içerebilir. Gelen kutusunda hangi ekin hangi alanları önerdiği anlaşılmalıdır.

## Karar

Mevcut belge seçicisi seçilen plan ve ek için ilgili otomatik öneriyi getirir. Rota güncel yanıt ETag’ini, çalışma alanı ve AI iznini, yayın planını ve ekin özel kaynak koşullarını doğrular. Yalnız seçilen öneri ve geçerli revizyon okunur. Kaydedilen dosya özeti güncel içerikle eşleşmelidir.

## Sonuçlar

Düzenleme yetkili kullanıcı öneriyi mevcut düzenleyicide inceleyebilir. Yazma yalnız Kaydet ile yapılır. Otomatik öneri görüntüleme, kişi tarafından başlatılan geçici çıkarımı değiştirmez.
