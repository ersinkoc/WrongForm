# 0034 — Kalıcı event yeniden denemeleri

Durum: Kabul edildi

## Bağlam

Handler'ın başarısız yazımlarını geri almak ve kesin yeniden deneme takvimini saklamak gerekiyor. Bir kuyruğun aynı işi yeniden teslim etmesi yeni bir deneme sayılmamalı.

## Karar

İlk kuyruk teslimi tenant kapsamlı bir teslim satırı oluşturur. Nesil ve deneme numarası iş kimliğine eklenir. Worker satırı kilitler, handler'ı savepoint'te çalıştırır ve sonucu aynı transaction'da kaydeder. Platform taraması zamanı gelen işleri atomik olarak pg-boss'a taşır. Elle yeniden deneme yeni bir nesil açar.

## Sonuçlar

Tamamlanan teslimde üstveri kalır. Dead teslim, yeniden işlenebilmesi için zarfını saklar. Yönetim listesi zarfı ve handler hata ayrıntısını taşımaz.
