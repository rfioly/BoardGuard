"""Thin adapter to existing PySpice/NGspice, not a simulator. Ideal RC only.
Run separately with installed PySpice and NGspice shared lib. No user SPICE code.
"""
import sys, json, math
import numpy as np
from PySpice.Spice.Netlist import Circuit
from PySpice.Spice.NgSpice.Shared import NgSpiceShared
from PySpice.Unit import u_V,u_Hz,u_kHz
model=json.load(sys.stdin)
r,c=model['ohms'],model['farads']
assert type(r) in (int,float) and type(c) in (int,float) and math.isfinite(r) and math.isfinite(c) and 1<=r<=1e7 and 1e-12<=c<=1e-2
sim=NgSpiceShared.new_instance()
ckt=Circuit('BoardGuard ideal RC contract')
ckt.SinusoidalVoltageSource('input','vin',ckt.gnd,amplitude=1@u_V)
ckt.R(1,'vin','out',r); ckt.C(1,'out',ckt.gnd,c)
a=ckt.simulator(temperature=25,nominal_temperature=25).ac(start_frequency=1@u_Hz,stop_frequency=10@u_kHz,number_of_points=200,variation='dec')
f=np.asarray(a.frequency,dtype=float); y=20*np.log10(np.abs(np.asarray(a['out'])))
assert len(f)==801 and np.isfinite(f).all() and np.isfinite(y).all() and np.all(np.diff(f)>0) and y[0]>-3.01029995664>y[-1]
cutoff=float(np.exp(np.interp(-3.01029995664,y[::-1],np.log(f[::-1]))))
# Analytic cross-check detects mapping/unit error; not a substitute for engine data.
assert abs(cutoff-1/(2*math.pi*r*c))/(1/(2*math.pi*r*c))<.001
print(json.dumps({'modelSha256':model['sha256'],'engine':'ngspice','version':str(sim.ngspice_version),'samples':len(f),'cutoffHz':cutoff},allow_nan=False))
