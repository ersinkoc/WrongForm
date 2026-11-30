# 0128 — Yönetim belge başlıkları

Durum: Kabul edildi

## Bağlam

Yönetim SPA'sı farklı görünümleri açtığında belge başlığı sabit kaldığı için tarayıcı sekmeleri adım veya sayfayı belirtmiyordu. [WCAG 2.2 §2.4.2](https://www.w3.org/WAI/WCAG22/Understanding/page-titled.html)

## Karar

Her yönetim sayfası ve kimlik adımının ana başlığı, çevrilmiş görünüm adı ve `WrongForm` ile belge başlığını günceller. Kuruluş ayarlarında görünüm adı kullanılır. Yükleme sırasında başlangıç başlığı `WrongForm` olarak kalır. Alt bölümler ve diyaloglar belge başlığını paylaşır.

## Sonuçlar

Tarayıcı başlığı History API gezinmesini, aynı URL'deki MFA adımlarını ve dil değişimini izler. Üretim kurulumu Chromium kontrolü bu davranışı sınar.
