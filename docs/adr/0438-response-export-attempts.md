# ADR 0438 — Export işinin kuyruğu ve deneme kaydı

Durum: Kabul edildi

## Bağlam

Bir worker, işin ortasında durabilir veya özel dosya aktarımından sonra veritabanı bağlantısını kaybedebilir. Aynı isteğin yeniden teslimi aynı çıktı kaydını ikinci kez oluşturmamalıdır.

## Karar

İstek export kaydıyla aynı işlemde `core.export_requested` olayını ekler. Çekirdek tüketici, export kimliğinden türetilen UUID ile pg-boss'a tek yazım işi gönderir. Kuyruk iki altyapı tekrarından sonra hata kuyruğuyla işi kapatır. Tamamlanmış kayıtlar yeniden çalışmaz.

Başlangıç ve sonuç öncesinde etkin kuruluş, hesap, üyelik veya API anahtarı ve form çalışma alanında iki yanıt izni doğrulanır. Deneme kendi dosya anahtarını alır. Yalnız güncel deneme ilerlemeyi ve sonucu yazar. Büyük okumada kaynak yanıt sayısı her 1.000 satırda yayınlanır. Tek bağlantılı havuzda sayı sonuç işleminde eklenir.

Dosya kaydı, `ready` durumu ve `export.completed` aynı işlemde yazılır. Çıktı yedi gün açılabilir. Başarısız veya yerini başka denemenin aldığı nesne, kendi iş kaydı kilitlenip yayımlanmadığı görüldüğünde kaldırılır. Sonuç durumu belirlenemeyen nesne özel depoda kalır.

## Sonuçlar

Eşzamanlı teslimler ve işlem tekrarları tek yayımlanmış dosya ile kapanır. Çıktı talep edildiğinde yetki, erişim sırasında tekrar uygulanır.
