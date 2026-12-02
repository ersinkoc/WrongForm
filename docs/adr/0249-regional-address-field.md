# ADR 0249 — Yerel katkıya göre adres bileşenleri

Durum: Kabul edildi

## Bağlam

Adres formu ülkeye özgü alan adları, sıra ve posta kodu biçimini kullanır. Çekirdek, ülke kurallarını locale katkısından alır.

## Karar

Adres biçimi sunucu ve runtime locale kayıtlarından okunur. Aynı ülkeye ait katkılar telefon metadatasındaki önceliği paylaşır. Kurulu `locale-en` Türkiye ve ABD biçimlerini sağlar. Ülkeyi tasarımcı sabitleyebilir veya izinli bir liste seçebilir. Ülke değiştirilince önceki ülkenin ek alanları temizlenir.

Adres değerleri ortak `Address` şemasını kullanır. Yerel kural, gerekli bileşenleri ve güvenli desenleri işler. Ülke bileşenleri mevcut autocomplete adlarını kullanır. İsteğe bağlı boş alan gönderim değeri üretmez. Adres biçiminin eklentisi yayın kilidine eklenir.

## Sonuçlar

Doldurma ve salt okunur kipler aynı yerel biçimi kullanır. Ek ülke biçimleri locale eklentisi katkısıyla gelir.

- [PTT adres yazım standartları](https://postakodu.ptt.gov.tr/dosyalar/adres.pdf?v=1.0.22#page=3)
- [USPS adresleme standartları](https://pe.usps.com/text/pub28/welcome.htm)
