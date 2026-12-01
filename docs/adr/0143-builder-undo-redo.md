# 0143 — Eşzamanlı düzenlemede geri al ve yinele

Durum: Kabul edildi

## Bağlam

Geri alma, kullanıcının değişikliğini güncel taslakta tersine çevirir. Başka bir editör, istemci ters işlemi hesapladıktan sonra da yazabilir.

## Karar

- Store, kendi gönderdiği ve sunucunun uyguladığı `user` ve `ai` işlemlerinden Statekeeper komutları oluşturur. Önceki değerler ve ters op'lar sunucunun kaydettiği işlem sırasından çıkarılır. Sıradaki gönderimler sonuçlandığında geri al ve yinele kullanılabilir. Bağlantı kesilirse onaylı geçmişten hesaplanan bir komut, normal kuyruğa eklenebilir.
- Sonraki yazılar aynı nesne ve örtüşen özellik yollarıyla veya geri alınacak eklemenin alt ağacıyla çakışıyorsa ilgili ters op atlanır. Taşıma ve geri ekleme, özgün konumun sağındaki ilk sağ kalan kardeşin önüne yerleşir. Böyle bir kardeş kalmadığında listenin sonu kullanılır.
- Kalan ters op'lar `mode: 'compensation'` ile atomik gönderilir. Sunucu eşleşen revizyonu kilit altında doğrular. Yarış kaybedilirse makbuz `revision_changed` olur ve kullanıcı güncel geçmişle yeniden deneyebilir. Hook veto yetkisini korur. Gövde değişikliği `compensation_modified` ile reddedilir.
- Ters işlemin makbuzu geldiğinde, gerçekten geri alınan op'lardan karşı yönün komutu üretilir. Atlanan op kimlikleri arayüze bildirilir. Yeni etkili yerel düzenleme yineleme geçmişini temizler. Geçmiş boşluğundan snapshot'a geçiş komut geçmişini sıfırlar.

## Sonuçlar

İleri/geri geçmişi oturum belleğindedir. En son 100 komut tutulur. Kabul edilen düzeltmeler, diğer düzenlemelerle aynı işlem ve makbuz geçmişine yazılır.
