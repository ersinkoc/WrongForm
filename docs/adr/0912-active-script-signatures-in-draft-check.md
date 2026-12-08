# ADR 0912 — Taslak denetiminde etkin fonksiyon imzası

Durum: Kabul edildi

## Bağlam

Kullanıcı, bir kuruluş fonksiyonuna başvuran taslağın yayın öncesi kurallarını kontrol edebilmelidir.

## Karar

Denetim, aynı kuruluşun etkin fonksiyon sürümlerinin künyesini okur ve ifade analizine tür imzalarını ekler. Ayrıştırılmış çağrılardan yalnız bu taslağın kullandığı adlar belirlenir. Bir eklenti aynı adı kullanıyorsa denetim açıklamalı hata verir. Kaynak metni okunmaz veya çalıştırılmaz.

## Sonuçlar

Eksik, etkinleştirilmemiş veya başka kuruluşa ait ad, normal ifade hatası olur.
