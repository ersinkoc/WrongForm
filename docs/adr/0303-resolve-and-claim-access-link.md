# ADR 0303 — Anonim bağlantı çözümleme ve kullanım hakkı

Durum: Kabul edildi

## Bağlam

Bir bağlantı tenant oturumu olmadan açılabilmelidir. Bilinen ve kapalı bir bağlantı ile bulunamayan adres farklı görünür. Aynı son kullanım hakkı iki gönderime verilemez.

## Karar

Adres veya SHA-256 token özeti platform sorgusundan yalnız tenant ve bağlantı kimliğini bulur. Politika, form, yayın sürümü ve ön doldurma tenant kapsamındaki ikinci sorguda okunur. Askıya alınmış tenant ve arşivlenen form bulunamadı sayılır. Yayın, duraklatma, iptal, açılış, son kullanma ve kullanım sınırı kapalı gerekçeleri üretir.

Açma saati kapsanır, kapanış saati kapsam dışındadır. Kapalı mesaj yalnız yayınlanmış şemadan alınır. Kullanım hakkı son kayıt transaction'ında form ve tenant kilidiyle, bağlantı sayacını koşullu artırarak alınır. Görüntüleme sayaç artırmaz.

## Sonuçlar

Bağlantı geçmişi korunur. İki eşzamanlı işlem tek kalan hakkı paylaşamaz. Geri alınan kayıt hakkı tüketmez.
