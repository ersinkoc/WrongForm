# ADR 0485 — PDF belge iptali

Durum: Kabul edildi

## Bağlam

Kuruluş yanlış veya eski bir PDF'nin indirilmesini durdurmalı ve işlemi denetim geçmişinde görebilmelidir.

## Karar

İptal, etkin yanıtın çalışma alanında yanıt okuma, belge okuma ve belge yönetme yetkisi gerektirir. Yönetici yanlış içerik, yeni sürümle değiştirme, mükerrer kopya veya diğer nedenlerinden birini seçer. İşlem belgeyi kilitler, ilk iptal zamanını yazar ve aynı işlemde olayı ve denetim kaydını ekler. Sonraki çağrılar ilk zamanı döndürür.

İptal edilen belgenin özel dosyası arşivlenmiş durumda kalır. İndirme ucu güncel iptal durumunu kontrol eder. Belgeler sekmesi iptal durumunu gösterir.

## Sonuçlar

Süresi dolmamış indirme bağlantısı iptal sonrasında dosya sunmaz. Denetim kaydında serbest metin yerine neden anahtarı bulunur.
