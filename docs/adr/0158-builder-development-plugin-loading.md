# 0158 — Vite geliştirme sayfasında alan modülleri

Durum: Kabul edildi

## Bağlam

Üretimde yönetim belgesi import map'i ve paylaşılan React'i sunucudan alır. `pnpm dev` sırasında Vite kendi HTML ve modül grafiğini üretir.

## Karar

- Düzenleyici geliştirme kipinde aynı origin'deki proxy üzerinden oturumlu düzenleyici belgesini okur. Etkin runtime modüllerini mevcut import map'ten seçer.
- Vite bu modülleri doğrulanmış yerel API asset uçlarından yükler. React, SDK ve UI import'ları yönetim uygulamasıyla aynı geliştirme grafiğinde çözülür. Yükleme yalnız standart `/_plugins/<id>/<version>/runtime.js` varlıklarını ve geliştirme özetini kabul eder.
- WebSocket proxy'si tarayıcının Origin değerini sunucuya iletir. Sunucu aynı kuruluş oturumunu ve izin kurallarını kullanır.

## Sonuçlar

Yerel Vite ve dağıtım kabuğu aynı eklenti tanımlarını, renderer denetimlerini ve taslak kaydını kullanır.
