# 0062 — Radix odak katmanları ve tema kapsamı

Durum: Kabul edildi

## Bağlam

Modal, onay, popover ve tooltip bileşenlerinin odak davranışları farklıdır. Tenant önizlemesi içinde açılan içerik aynı renk, yön ve kontrast değerlerini kullanır.

## Karar

Radix Root, Trigger ve rol parçalarını bileşik UI API'sinde koru. Content, varsayılan olarak tema kapsamında kalır ve taşma durumlarında açık bir portal kapsayıcısı alır. Combobox açılır listesi Radix dismissable-layer yığınına katılır.

## Sonuçlar

Odak sınırları, klavye kapaması ve odak dönüşü kütüphane tarafından yönetilir. Dialog içindeki Combobox önce kendi listesini kapatır.
