# ADR 0600 — Yanıt toplama sorgusunun sözleşmesi

Durum: Kabul edildi

## Bağlam

Veriye soru sorma özelliğinin modelden gelen yapılandırılmış planı doğrulanmalıdır. Var olan yanıt filtreleri ve alan adları toplama planında da kullanılır.

## Karar

Plan en çok iki ayrı boyut ve sekiz metrik içerir. Satır sınırı 1–100 aralığındadır ve varsayılan 100'dür. `count` alan olmadan kullanılabilir. Kalan metrikler alan belirtir. Boyut adları ve metrik takma adları sonuçta benzersizdir. Sıralama yalnız bu isimlerden birini kullanır.

## Sonuçlar

Sözdizimi doğrulanan plan derleyiciye gider. Kuruluş, form, çalışma alanı, hassas alanlar, uygun alan türleri ve küçük gruplar derleyicide ayrıca denetlenir.
