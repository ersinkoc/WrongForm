# ADR 0251 — Gizli cevabın kaynak ve formülü

Durum: Kabul edildi

## Bağlam

Form tasarımcıları görünür yerleşim kullanmadan diğer cevaplardan veya erişim bağlantısından bir değer elde eder.

## Karar

Gizli alan her kaynakta hesaplanan `logic.value` kullanır. İfade kaynağında tasarımcı WFX yazar. Öndoldurma ve URL kaynağında eklenti seçilen parametreden sabit WFX üretir. Ayar ve formül tek taslak işlemidir. Yayın denetimi yönetilen formülün kaynağa uymasını doğrular.

`$link.prefill` ve `$link.url`, oturum başlatan sunucunun hazırladığı iki ayrı veri kümesidir. URL kümesinde bağlantı politikasının izin verdiği alanlar bulunur. Katılımcı cevapları bu bağlamı değiştirmez. Faz 3 bağlantı ve oturum servisi iki kümeyi doğrulanmış kaynaklardan üretir.

## Sonuçlar

Tasarımda alan seçilir. Doldurma yerleşiminden çıkarılan hesaplanan değer diğer kurallara açık kalır. Önizleme ifadeleri motorla denenebilir.
