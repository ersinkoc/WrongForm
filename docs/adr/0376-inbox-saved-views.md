# ADR 0376 — Kişisel ve paylaşılan yanıt görünümleri

Durum: Kabul edildi

## Bağlam

Yanıt filtresi, sıra ve kolon seçimi kişisel ya da çalışma alanıyla paylaşılan bir görünüm olarak saklanır.

## Karar

Her görünüm aynı tenant ve form kapsamındadır. Kişisel görünümü yalnız sahibi açar ve düzenler. Paylaşılan görünümü çalışma alanında yanıt okuma yetkisi olanlar görür. Paylaşılan görünümü oluşturma, düzenleme ve paylaşım durumu değişikliği yanıt düzenleme yetkisi ister. API anahtarı paylaşılan görünümü kendi izinleriyle kullanır.

Görünüm kaydedilirken sorgu geçerli yayın kataloğuyla doğrulanır. Düzenleme güncel revizyon ister. Uygulama sırasında verilen filtre, sıra ve kolon seçimleri kayıtlı karşılıklarını değiştirir. Sorgu geçerli yayında yeniden doğrulanır. İmleç etkin sorgu, yayın ve görünüm revizyonunu kapsar.

## Sonuçlar

Kişisel filtreler başka üyelerce okunamaz. Eski görünüm, yayın alanları değiştiğinde düzenlenerek güncellenebilir.
