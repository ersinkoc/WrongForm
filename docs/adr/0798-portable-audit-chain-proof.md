# ADR 0798 — Taşınabilir denetim zinciri kanıtı

Durum: Kabul edildi

## Bağlam

Kurulum yöneticisi bir kuruluşun zincirini dosyaya aktarabilmeli ve daha sonra yerelde doğrulayabilmelidir.

## Karar

- JSONL dosyasının ilk satırı sürüm, kapsam, kayıt sayısı, son sıra ve zincir başını taşır. Sonraki satırlar önceki özet, özet ve PostgreSQL'in özetlediği UTF-8 JSON dizisini taşır.
- Dışa aktarma kurulum hesabıyla yetkilendirilir. Aynı PostgreSQL anlık görüntüsü içinde zincir denetlenir ve kayıtlar artan sırayla akıtılır.
- Çevrimdışı doğrulayıcı sıra, kapsam, özetler ve dosyanın sonunu denetler. İsteğe bağlı güvenilir zincir başı, aynı özet çevrimdışı başka bir kaynaktan edinildiyse ikinci kontrol sağlar.

## Sonuçlar

Dışa aktarılan dosya yalnız seçilen kapsamın denetim kayıtları için bir arşiv ve doğrulama girdisidir.
