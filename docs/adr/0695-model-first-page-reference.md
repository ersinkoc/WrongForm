# ADR 0695 — Boş form önerisinde ilk sayfanın model başvurusu

Durum: Kabul edildi

## Bağlam

Boş form oluştururken model tek mevcut sayfayı kullanır. Uzun ve her istekte değişen başlangıç kimliğiyle aynı sentetik istemin geçerli yanıtı kararsız kaldı.

## Karar

Boş başlangıç sayfası model bağlamında sabit bir başvuru taşır. Model şeması bu başvuruyu ve yeni sayfa etiketlerini kabul eder. Öneri doğrulanırken yalnız yapısal sayfa başvuruları formun gerçek kimliğine çözülür. Yeni sayfa ve alanların kimlikleri mevcut üreticiden alınır.

## Sonuçlar

Kayıt ve inceleme gerçek sayfa kimliğini kullanır. Mevcut formların düzenleme ve sohbet bağlamlarında gerçek kimlikler görünür.
