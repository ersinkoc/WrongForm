# ADR 0298 — Editör belgesinde hazır eklenti haritası

Durum: Kabul edildi

## Bağlam

Doğrudan editör açılışında sunucu doğrulanmış çalışma zamanı haritasını HTML'e ekler. İstemci aynı belgeyi yeniden okuyunca ikinci isteğin geçici sorunu, eklentiler erişilebilirken bile editörü durduruyor.

## Karar

Sunucu doğrulanmış tenant oturumunun editör belgesinde import map'i form ve tenant kimlikleriyle işaretler. Üretim editörü yalnız her iki kimlik de eşleştiğinde belgedeki çalışma zamanı haritasını kullanır. Başka bir belge içinden geçiş ve Vite geliştirme modu kanonik editör belgesini okumaya devam eder.

## Sonuçlar

Normal gezinmede eklentiler belgenin SRI ve CSP denetimlerinden geçer. İkinci belge isteği açılışı engellemez. Diğer belgeden gelen harita güncel form ve tenant belgesinden alınır.
