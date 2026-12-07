# ADR 0622 — Çeviri incelemesini mevcut taslak işlemlerine dönüştür
Durum: Kabul edildi

## Bağlam

Bir öneride aynı alan, seçenek listesi veya onay ayarı için birçok dil satırı bulunabilir.

## Karar

Uygulama sırasında metin kimliklerini aynı kayıtlı taslak ve etkin katalogdan yeniden hesapla. Hedef dil ve korunan metin parçalarını denetle. Sadece seçilen metinlerin hedef dil değerini değiştir. Aynı özellikteki değişiklikleri bir işlem altında topla ve taslak protokolünün işlem sınırını uygula.

## Sonuçlar

Normal işlem doğrulaması, eşzamanlı revizyon denetimi ve geri alma altyapısı kullanılabilir. Çeviri modeli form yollarına yazma yetkisi almaz.
