# ADR 0830 — Hassas formun tekrar makbuzunu şifrele

Durum: Kabul edildi

## Bağlam

Gönderim sonrası onay metni veya yönlendirme adresi form değerlerine göre hesaplanabilir. İdempotent istek, bu makbuzu 24 saat saklar ve aynı katılımcıya tekrar verir.

## Karar

Hassas alanı bulunan yayının saklanan tekrar makbuzunu kurulum anahtar halkasıyla şifrele. Kimlik doğrulama verisini kuruluş, katılımcı oturumu ve idempotency anahtar özetiyle bağla. Okumada eski açık makbuz biçimini de kabul et. Katılımcının HTTP makbuz gösterimini koru.

## Sonuçlar

Yeni tekrar kayıtları hassas alanlardan türetilen onay metni veya adresi açık biçimde taşımaz. Farklı oturum veya idempotency anahtarı aynı zarfı kullanamaz. Önceki sürümün makbuzları normal tekrar süresi boyunca okunabilir.
