# 0150 — Repeat düzenleme ve tasarım çerçevesi

Durum: Kabul edildi

## Bağlam

Form doldururken tekrar satırları düzenlenir. Builder aynı node'ları seçim ve ortak düzenleme durumuyla çizer.

## Karar

- Repeat kart ve tablo yerleşimini sağlar. Ekleme ve kaldırma yalnız doldurma kipinde, engine durumu ve min/max izin verdiğinde görünür. İfadeyle sayılan tekrarlar engine sayısını kullanır.
- Tasarım çerçevesi seçimi, hayaleti, gizli durumu, mantık, yorum ve presence göstergelerini çizer. Canvas, etkileşim işleyicilerini ve tutamaçları geçirir. Kayıtlı alan denetimleri tasarımda odaklanamaz.

## Sonuçlar

Form doldurucusu ve builder aynı şema ağacını paylaşır. Builder'ın işlem kararı ve dragkit bağlantısı P2-T08'e aittir.
