# 0149 — Form ağacı ve istemci renderer kaydı

Durum: Kabul edildi

## Bağlam

Builder önizlemesi ve form doldurma ekranı, aynı şema ve engine durumuyla eklenti alanlarını çizer.

## Karar

- İstemci kayıt yüzeyi eklenti kimliğiyle kapsamlanır. Renderer çözümü tam alan tipi, kayıtlı sürüm ve doğrulanan props ister. Kullanılamayan tür, erişilebilir bir yer tutucu gösterir.
- SDK alan denetimine mevcut açıklama, hata ve zorunluluk özniteliklerini iletir.
- Form görünümü engine değişikliklerini dinler. Genel form görünümü tek sayfa kipinde görünür sayfaları gösterir. Sihirbazda çağıran etkin sayfayı seçer. Çağıran seçmemişse ilk görünür sayfa kullanılır. Tasarım ve salt okunur kiplerinde görünüm değer güncellemesi yapmaz.
- Repeat alanlarının yolu engine'in sıfır tabanlı satır yoluyla eşleşir. Tasarımda boş tekrar için bir şablon satırı görünür.

## Sonuçlar

Alan tiplerinin kontrolü eklentide, yerleşim ve değer yolu ortak renderer'dadır. Repeat düzenleme kontrolleri ve builder tutamaçları ana görevde bağlanır.
