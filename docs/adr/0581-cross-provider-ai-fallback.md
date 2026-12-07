# ADR 0581 — Yedek AI sağlayıcısı

Durum: Kabul edildi

## Bağlam

Birinci sağlayıcının geçici kesintisinde aynı sağlayıcıdaki başka bir model de erişilemez olabilir. Kuruluş mevcut etkin sağlayıcılar arasında ayrı bir yedek hedef seçebilmeli.

## Karar

AI seçimi isteğe bağlı `fallback: { provider, model }` saklar. Yeni alan verilmediğinde mevcut açık yedek hedef korunur, `null` ile kaldırılır. Eski `fallbackModel` kayıtları varsayılan sağlayıcıda çalışır. İkisi birlikte girilirse açık hedef kullanılır.

İlk üretim ADR 0579'daki koşulları sağlarsa etkin, farklı yedek hedef kendi yapılandırmasını yükler. Aynı hazırlanmış istek kullanılır ve hedef için yetenek ile kota denetlenir. Yedek hedef devre dışıysa birincil hata döner. Bağlantı denetimi `target=fallback` ile kayıtlı yedeği sınar.

## Sonuçlar

Ayarı yazan kuruluş yöneticisi mevcut sağlayıcı yetkilerini kullanır. İstemci tek bir modelden çıktı alır ve iki denemenin kullanımı ayrı muhasebeleştirilir.
