# 0036 — Eklenti event cephesi

Durum: Kabul edildi

## Bağlam

Bir eklenti ad alanı çekirdek event önekiyle çakışabilir. Asenkron event handler'ın ürettiği event, üst işlem geri alındığında onunla birlikte geri alınmalıdır.

## Karar

Onaysız aboneliği hem desenle hem katalogdaki event sahipliğiyle sınırla. Diğer event'ler için tam desenin bildirilmesini ve onaylanmasını iste. Yayını etkin tenant'a bağla. Handler'a ait asenkron kapsam mevcut transaction ve üst event bilgisini taşır. Eklenti bağlamı iptal edildiğinde tanım ve aboneliklerini kaldır.

## Sonuçlar

Eklenti ham SQL erişimi almadan aynı transaction'a event ekleyebilir. Ad alanı çakışması çekirdek event erişimi vermez. Handler'dan sarkan yayınlar kapanmış kapsamı kullanamaz.
