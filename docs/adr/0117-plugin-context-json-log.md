# 0117 — Eklenti bağlamı ile JSON kayıt

Durum: Kabul edildi

## Bağlam

Eklentiler aynı süreçte farklı tenant ve istekler için çalışabilir. Hazır olma satırını otomasyon stdout üzerinden okur.

## Karar

Süreç logları stderr'e JSON olarak yazılır. Eklenti bağlamı yazım anında istek deposundan okunur. Kernel kimlik alanları eklentinin verdiği alanların üzerine yazılır. Bilinen PII ve sır alanları ile hassas işaretli değerler çıkıştan önce maskelenir.

## Sonuçlar

Zamanlanmış iş ve olay teslimi kayıtları kendi tenant ve istek kimliğini taşır. Başlangıçta bulunmayan bağlam null olur.
