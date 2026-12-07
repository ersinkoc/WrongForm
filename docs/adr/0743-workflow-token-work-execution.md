# ADR 0743 — Akış işinin token kapsamı

Durum: Kabul edildi

## Bağlam

Adım işi yeniden yürütülebilir, zamanlayıcı geç gelebilir ve yanıt artık işlenebilir olmayabilir.

## Karar

İşçi açık çalıştırmayı kuruluş anahtarıyla kilitler. Adım yalnız etkin token, zamanlayıcı yalnız bekleyen token ile eşleşince çağrılır. Sonuç anahtarı mevcutsa eklenti tekrar çağrılmaz. Yanıt artık erişilebilir değilse işlem durur. İç adım sonucu ve sonraki iş komutu aynı işleme yazılır. Eklentiye verilen üstveri yazıcısı yalnız kaynak yanıtı günceller ve mevcut denetim akışını kullanır.

## Sonuçlar

Geç kalan iş daha yeni adımı ilerletmez. Görev ve dış işlem adaptörleri aynı yetkili token bağlamını alır.
