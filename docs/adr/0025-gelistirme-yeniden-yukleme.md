# 0025 — Geliştirme modunda eklenti yenileme

Durum: Kabul edildi

## Bağlam

Bir tüketici setup sırasında sağlayıcıdan servis alabilir. Sağlayıcı yenilenirken bu referansların ve lifecycle kayıtlarının da değiştirilmesi gerekir. Node ESM modülleri URL'ye göre önbelleğe alınır.

## Karar

Kernel yenilenecek kurulu sürümü ve etkilenen grafiği önceden doğrular. PluginHost hedefi ve tüketicilerini ters sırayla kapatır ve yeni setup'ı dondurulmuş kayıt kataloğunun host kayıt yoluyla yürütür. Yenilenen ESM girişleri yeni bir URL sorgu değeriyle değerlendirilir.

## Sonuçlar

Üretim kernel'i işlemi reddeder. Bağımsız eklentiler yeniden başlatılmaz. Eklenti URL kayıtları geliştirme sürecinin ömrü boyunca Node önbelleğinde kalır.
