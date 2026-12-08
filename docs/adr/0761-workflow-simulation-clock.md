# ADR 0761 — Akış simülasyonunda test saati

Durum: Kabul edildi

## Bağlam

Tasarımcı yayımlamadan önce koşulların, kararların ve beklemelerin sonucunu görmek istiyor. Simülasyon bir gerçek çalıştırma oluşturmaz.

## Karar

Simülasyon normal saf durum makinesine adım sonuçları verir. Adım planı, örnek veri ve test saati çağıran tarafından sağlanır. Simülasyon yalnız bellekte bir olay kuyruğu kullanır. Test saati ileri alındığında zamanı gelen sonuçlar işlenir. Gerçek işçi, veri yazma ve gönderim hizmetleri çağrılmaz.

## Sonuçlar

Aynı girdiler aynı adım geçmişini verir. Bekleyen kararlar ve zamanlayıcılar kullanıcıya ayrı gösterilebilir. Sağlayıcı sonuçlarını denemek için sahte sonuç gerekir.
