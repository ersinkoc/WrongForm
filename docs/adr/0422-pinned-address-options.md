# ADR 0422 — Yayımlanmış adres seçenekleri

Durum: Kabul edildi

## Bağlam

Adres biçiminde ülke, eyalet ve ilçe etiketleri değişebiliyor. Adres formu ortak doğrulamada aynı kararlı seçenekleri kullanmalı ve bağlantı beklemeden doldurulabilmeli.

## Karar

Adres biçimi doğrudan bir seçenek listesi veya önceki bir liste alanının değerine bağlı seçenek grupları bildirebilir. Mevcut statik sağlayıcılar ve adres biçimleri aynı paket verisinden üretilir. Seçenek bilgisi mevcut sürüm kilidi ve doğrulanmış runtime paketiyle taşınır. Adres için yeni uzak seçenek ucu gerekmez.

`core-fields/address` içindeki `useAddressOptions` ayarı eski şemalarda kapalı kalır. Yeni düzenleyici adres alanı bu ayarla açılır ve eski alanlar düzenleyicide etkinleştirilebilir. Kod alanları izinli ülke ve il ilişkisine göre doğrulanır. Geçersiz ilişki bileşen yolunda hata verir. İl değişikliği kendisine bağlı seçimleri, ülke değişikliği önceki ülkenin tüm adres parçalarını temizler.

## Sonuçlar

Kayıt ve WFX kararlı kodu taşır. Yapılandırılmış adresi gösteren alan, etiketleri bağlamdan çözer. Eski serbest metinler eski form yapılandırmasıyla kullanılabilir.
