# ADR 0603 — Yanıt toplamalarına soru sorma

Durum: Kabul edildi

## Bağlam

Yanıt istatistikleri iki model çağrısı ister. Modelin ürettiği plan çalışma alanı yetkisini belirleyemez ve veritabanına doğrudan erişemez.

## Karar

Kuruluşta `ai:use` ve formun çalışma alanında `submissions:read` aranır. Yayımlanmış formun izinli alan kataloğu ADR 0602’ye göre hazırlanır. İlk istek soru, dil ve alan kataloğunu taşır. Sunucu tipli planı ayrıştırır ve SQL'i kendisi derler. İkinci istek yalnız soru, dil ve maskeli tabloyu taşır. Model planı, SQL, gizli etiketler ve yanıt satırları bu isteğin dışında kalır.

Sağlayıcı çağrıları açık veritabanı işlemi tutmaz. Toplama ve yanıt sunulmadan önce üyelik, formun çalışma alanı ve yayın yeniden denetlenir. Her çağrı `data.ask` özelliğiyle kuruluşun AI kotası, model politikası ve kişisel veri korumasından geçer.

## Sonuçlar

İstemci sabit JSON sözleşmesinden tabloyu veya grafik önerisini çizer. Hatalı plan, sağlayıcı arızası ve güncelliğini yitirmiş kapsam kodlu hata verir. Soru ve sonuç sunucu tarafından saklanmaz.
