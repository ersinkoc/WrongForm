# ADR 0933 — Yerel KMS sağlayıcısının zarfı

Durum: Kabul edildi

## Bağlam

Yanıt anahtar deposu eşzamansız sağlayıcıları çağırabilir. Yerel eklentinin kurulum sırlarına genel erişim almadan standart sağlayıcı sözleşmesini karşılaması gerekir.

## Karar

`kms-local`, `local` sağlayıcısını SDK ile kaydeder. Her çağrıya yalnız ana makinenin türettiği 32 baytlık KEK verilir. Bu çalışma zamanı yapılandırması saklanmaz ve yönetim uçlarına dönmez. Zarf, biçim baytı, rastgele 12 bayt nonce ve 32 bayt DEK için 16 bayt doğrulama etiketli AES-GCM çıktısı içerir. AAD, biçim sürümünü ve çağrıdaki tam anahtar başvurusunu bağlar. Geçersiz girdi veya doğrulama sonucu sabit sağlayıcı hatası verir.

## Sonuçlar

Eklenti kurulum ana anahtarına, dosyalara veya ağa erişmez. Mevcut `master:vN` zarfları ve anahtar seçimi olduğu gibi çalışır. Ana makinenin yeni sağlayıcıyı seçmesi ayrı bir adımda ele alınır.
