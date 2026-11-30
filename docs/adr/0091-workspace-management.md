# 0091 — Çalışma alanı ağacı ve izin atamaları

Durum: Kabul edildi

## Bağlam

Çalışma alanı grant'leri alt alanlarda etkili olur. Bir dalın taşınması atamaların etkili olduğu alanları değiştirebilir.

## Karar

Çalışma alanı değişiklikleri tenant satırı kilidi altında yürütülür. Taşıma mevcut ve hedef üst zincirleri doğrular, döngüleri reddeder ve zincirlerdeki atamaları aktörün tenant izinleriyle sınırlar. Kök yerinde kalır. Kullanılmayan yaprak arşivlenir.

Grant hedefi aktif tenant üyeliği veya aktif roldür. Atamalar aktörün sahip olduğu doğrudan tenant izinleriyle sınırlıdır. Bir grant'i kaldırmak kaydı iptal edilmiş olarak saklar. Alan ve grant revizyonu yazımları eşzamanlı sürüm kaybından korur.

## Sonuçlar

Arşivli alanlar ve iptal edilen atamalar yetki hesabından çıkar. Her değişiklik ve ilgili outbox olayı birlikte commit edilir.
