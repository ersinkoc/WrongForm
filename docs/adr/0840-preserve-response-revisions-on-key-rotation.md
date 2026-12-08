# ADR 0840 — Anahtar rotasyonunda yanıt revizyonlarını koru

Durum: Kabul edildi

## Bağlam

Yeniden şifreleme, cevap değerleri değişmediği halde saklanan zarfı değiştirir. Olağan düzenleme tetikleyicileri bu sırada yanıt ve içerik revizyonlarını ilerletiyordu.

## Karar

Anahtar işçisi yalnız mevcut zarfı, bildirilen eski sürümden kuruluşun etkin sürümüne değiştiren kapsamlı PostgreSQL işlevini çağırır. İşlevin geçici bakım bağlamında iki revizyon saklanır. Normal düzenlemeler var olan revizyon kurallarını uygular. İşlev, önceki sürümü ve kuruluş kapsamını doğrular. Yeniden şifrelemeden önce sunucu özgün zarfı doğrular.

## Sonuçlar

Anahtar rotasyonu çalışırken kullanıcının form düzenleme denetimi ve yanıt içeriğine bağlı hazırlık işleri aynı revizyonda kalır. Gerçek içerik değişikliği revizyonu ilerletmeye devam eder.
