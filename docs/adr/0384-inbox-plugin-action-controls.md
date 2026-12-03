# ADR 0384 — Gelen kutusu eklenti eylemlerinin denetimleri

Durum: Kabul edildi

## Bağlam

Eklenti eylemleri tek yanıt veya geçerli sayfanın seçili yanıtları üzerinde çalışabilir. İzinleri eklenti bildirir.

## Karar

Sunucunun döndürdüğü tekil eylemler ayrıntı çekmecesinde, toplu eylemler seçim çubuğunda gösterilir. İzinli toplu eklenti eylemi yanıt seçimini kullanılabilir kılar. Kullanıcı eylemi seçip etkilenecek yanıt sayısını gördükten sonra çalıştırır.

Basit nesne parametreleri, şemadaki metin, sayı, tamsayı, anahtar ve seçenek alanlarından düzenlenir. Karmaşık parametreler yapılandırılmış JSON olarak girilir. Eklenti çalıştırılmadan önce sunucu kendi VLD şemasıyla doğrular.

## Sonuçlar

Sonuç, eklentinin yerelleştirilmiş mesajını veya varsayılan tamamlanma durumunu gösterir. İstemci başarılı eylemden sonra yetkili yanıt verisini yeniden okur.
