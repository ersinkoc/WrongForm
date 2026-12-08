# ADR 0769 — Görev kutusunda kaynak ve tarih filtreleri

Durum: Kabul edildi

## Bağlam

Bir üye aynı kuruluşta birçok form için görev alabilir ve kendi tamamladığı kararları bulabilmelidir.

## Karar

- Kuruluş görev kutusu açık görevler ile üyenin bizzat tamamladığı görevler arasında geçiş verir.
- Form seçenekleri etkin üyenin erişebildiği görevlerin kaynaklarından gelir. Son tarih filtresi önümüzdeki 24 saati veya son tarihsiz görevleri seçer.
- Süzme ilk 50 sonuçtan önce yapılır. Tamamlanan görev geçmişi karar ve tamamlanma zamanı taşır.

## Sonuçlar

Yanıt sayfasındaki görev listesi açık görevleri ve mevcut erişim denetimlerini kullanır.
