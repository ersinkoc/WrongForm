# ADR 0697 — Forma uygulanamayan öneride doğrulama ayrıntısını kullan

Durum: Kabul edildi

## Bağlam

Modelin ilk önerisi hatalı alan ayarı içerdiğinde sonraki çağrı yalnız genel işlem hata kodunu gördü. Katalog dışı ayar ile yapısal kuralı ayıracak ayrıntı modele ulaşmadı.

## Karar

Var olan öneri döngüsü, yapısal sorunun kodunu ve yolunu kısa düzeltme açıklamasına ekler. Yeni bir alanın ayar doğrulaması başarısız olduğunda VLD düzeltme metnini kullanır.

## Sonuçlar

Deneme sınırı, taslak kopyasında uygulama ve kullanıcı incelemesi korunur. Başarısız öneri taslağa yazılmaz.
