# ADR 0585 — Kuruluş ayarlarında yedek hedef

Durum: Kabul edildi

## Bağlam

Kuruluş varsayılan modelle birlikte ayrı bir sağlayıcıda yedek model saklayabilir. Yönetici bu hedefi kaydetme ve sınama sırasında ayırt edebilmeli.

## Karar

AI ayarları varsayılan hedef, yedek hedef ve özellik atamalarını ayrı kontrollerle gösterir. Yedek denetimi kayıtlı yedek sağlayıcının model kataloğunu kullanır. Kaydetme mevcut kuruluş revizyonuyla yapılır. Önceki aynı sağlayıcı yedeği, varsayılan sağlayıcı ve yedek seçimi değişmedikçe eski davranışını korur. Varsayılan sağlayıcı değiştiğinde eski yedek sağlayıcı ve modeli açık hedef olarak saklanır.

## Sonuçlar

Yönetici yedek hedefi diğer hedeflerle aynı ekrandan seçer, doğrular veya kaldırır.
