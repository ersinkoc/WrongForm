# ADR 0964 — Kuruluşa özel veritabanı hedefinin kaydı

Durum: Kabul edildi

## Bağlam

Kurulum, belirli kuruluşların verisini ayrı bir veritabanında saklayabilmelidir. Yönlendirme kararı, kuruluşun kendi veritabanı rolünün değiştiremeyeceği bir kayıt ister.

## Karar

`core.tenants.db_target` birincildeki yetkili kayıttır. Var olan ve yeni kuruluşlar `shared` ile başlar. Özel hedef `dedicated:<ref>` biçimindedir. `<ref>` küçük harfle başlar ve 1 ila 63 küçük ASCII harf, rakam veya tire taşır. Bir özel hedef aynı anda yalnız bir kuruluşa bağlanabilir. Tenant işlem rolünün hedef değişikliği reddedilir.

## Sonuçlar

İlk migration yönlendirme kaydını hazırlar. Kurulum aracı ve hedef veritabanı kapsamı ayrı bir adımda bağlanır. Var olan kuruluş güncelleme uçları aynı kapsamla çalışır.
