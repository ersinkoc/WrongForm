# ADR 0461 — Kuruluşun kişisel veri talep kaydı

Durum: Kabul edildi

## Bağlam

Veri erişimi ve anonimleştirme talepleri kuruluş düzeyinde izlenir. İşleyicinin e-posta alanlarını özgün yayınla eşleştirebilmesi için adres güvenli biçimde geri okunabilmelidir.

## Karar

Kuruluş kapsamındaki `gdpr:manage` izni `export` ve `erase` kaydı açar. Yönetim API'si kayıt türünü, durumunu ve zamanını döndürür. Aynı idempotency anahtarı ve normalleştirilmiş gövde tek talep oluşturur.

Adres kırpılır, küçük harfe çevrilir ve tenant kapsamıyla HMAC alınır. Mevcut SecretStore adresi tenant ve talep kimliğine bağlı olarak şifreler. PostgreSQL kaydı zorunlu tenant RLS ile korunur. Denetim olayı yalnız talep kimliği ve türü taşır.

## Sonuçlar

İlk durum `recorded` değeridir. Veri eşleştirme ve erişim çıktısı ayrı adımlarda çalışır. Anonimleştirme ve süreli silme ayrı onay ve yürütme adımlarına bağlıdır.
