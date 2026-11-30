# 0052 — Conformance React mount denetimi

Durum: Kabul edildi

## Bağlam

Eklenti bileşenleri DOM veya React çalışma zamanına ihtiyaç duyar. Bir fonksiyonun kaydedilmiş olduğunu doğrulamak mount hatalarını göstermez.

## Karar

Alan tanımının varsayılan props ve doğrulanmış örnek değerini kullan. Kayıtlı renderer, inspector ve printer'ları React ve jsdom ile mount et. İlk render, eşzamanlı efektler ve unmount aynı geçici DOM kapsamındadır. Geliştirme React'inde `act`, üretim React'inde `flushSync` kullanılır.

## Sonuçlar

Renderer'ın üç modu ve iki düzenleyici bileşeni paketleme öncesinde gerçek React yaşam döngüsünden geçer.
