# ADR 0395 — Form temasında özel CSS

Durum: Kabul edildi

## Bağlam

Özel form CSS'inin form ağacında kalması ve dış kaynak çağrısı yapmaması gerekir.

## Karar

Tokenizer yorumları, tırnaklı metni, seçici listelerini ve iç içe `@media` bloklarını ayrıştırır. Her seçici `.wf-form` ile öneklenir. Tek başına `:scope` form kökünü seçer. Baştaki kardeş ve kolon bağlayıcıları, CSS escape dizileri ve iç içe stil kuralları reddedilir.

Bildirim değerleri güvenli CSS işlevleriyle sınırlıdır. `url()` yalnız Base64 PNG, JPEG, GIF, WebP veya AVIF kabul eder. `position` açık bir güvenli değer alır. Ağ çağrısı, dışarı açılan at-rule, `behavior` ve bağlama özellikleri reddedilir. Boyut sınırı UTF-8 olarak 20 KiB'dir.

## Sonuçlar

Geçerli CSS form alanına uygulanır. Önizleme ayrı bir kapsayıcı içinde çizilir. Geçersiz CSS, hata konumu ile düzenleyiciye döner.
